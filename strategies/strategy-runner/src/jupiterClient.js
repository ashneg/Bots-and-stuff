import fetch from 'node-fetch';
import { Connection, PublicKey, Keypair, Transaction, VersionedTransaction } from '@solana/web3.js';
import { getAssociatedTokenAddress, TOKEN_PROGRAM_ID } from '@solana/spl-token';
import bs58 from 'bs58';
import logger from './utils/logger.js';

// Jupiter API endpoints
// Note: lite-api.jup.ag/quote endpoint has been deprecated for market orders
// Using the standard v6 quote API for market orders
const JUPITER_MARKET_QUOTE_API_URL = 'https://quote-api.jup.ag/v6/quote';
const JUPITER_SWAP_API_URL = 'https://quote-api.jup.ag/v6/swap';

// Jupiter Limit Order API endpoints
const JUPITER_LIMIT_BASE_URL = 'https://lite-api.jup.ag/trigger/v1';
const JUPITER_LIMIT_CREATE_ORDER_URL = `${JUPITER_LIMIT_BASE_URL}/createOrder`;
const JUPITER_LIMIT_EXECUTE_URL = `${JUPITER_LIMIT_BASE_URL}/execute`;
const JUPITER_LIMIT_CANCEL_ORDER_URL = `${JUPITER_LIMIT_BASE_URL}/cancelOrder`;
const JUPITER_LIMIT_CANCEL_ORDERS_URL = `${JUPITER_LIMIT_BASE_URL}/cancelOrders`;
const JUPITER_LIMIT_GET_ORDERS_URL = `${JUPITER_LIMIT_BASE_URL}/getTriggerOrders`;

// Token mints will be provided dynamically from strategy configuration

export class JupiterClient {
  constructor() {
    const rpcUrl = process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';
    this.connection = new Connection(rpcUrl);
    this.privateKey = process.env.JUPITER_PRIVATE_KEY;
    this.slippageBps = parseInt(process.env.JUPITER_SLIPPAGE_BPS) || 100;
    
    if (this.privateKey) {
      this.wallet = Keypair.fromSecretKey(bs58.decode(this.privateKey));
      logger.info(`Jupiter client initialized with wallet: ${this.wallet.publicKey.toString()}`);
    } else {
      logger.warn('Jupiter private key not configured - only quote functionality available');
    }
  }

  /**
   * Split base asset into two parts based on Meteora pool requirements
   * @param {string} poolAddress - Meteora DLMM pool address
   * @param {number} baseAmount - Total amount in USD
   * @param {string} baseCurrency - Base currency (USDC, USDT, etc.)
   * @param {object} tokenMints - Optional token mints from frontend {tokenXMint, tokenYMint}
   * @returns {Promise<object>}
   */
  async splitBaseAsset(poolAddress, baseAmount, baseCurrency = 'USDC', tokenMints = {}) {
    try {
      logger.info('Splitting base asset for Meteora pool', { poolAddress, baseAmount, baseCurrency });
      
      // Get pool info to determine the two tokens
      const poolInfo = await this.getPoolTokens(poolAddress, null, tokenMints);
      
      // Calculate split amounts (50/50 for now)
      const splitAmount = baseAmount / 2;
      
      // Build custom mints object from pool info
      const customMints = {};
      if (poolInfo.tokenA.mint && poolInfo.tokenA.symbol) {
        customMints[poolInfo.tokenA.symbol] = poolInfo.tokenA.mint;
      }
      if (poolInfo.tokenB.mint && poolInfo.tokenB.symbol) {
        customMints[poolInfo.tokenB.symbol] = poolInfo.tokenB.mint;
      }
      
      // Perform only ONE swap: baseCurrency to the non-base token
      let swapResults = [];
      
      if (poolInfo.tokenA.symbol === baseCurrency) {
        // TokenA is base currency, only swap to TokenB
        swapResults = [
          { outputAmount: splitAmount, transactions: [] }, // No swap needed for base token
          await this.swapToToken(baseCurrency, poolInfo.tokenB.symbol, splitAmount, customMints)
        ];
      } else if (poolInfo.tokenB.symbol === baseCurrency) {
        // TokenB is base currency, only swap to TokenA  
        swapResults = [
          await this.swapToToken(baseCurrency, poolInfo.tokenA.symbol, splitAmount, customMints),
          { outputAmount: splitAmount, transactions: [] } // No swap needed for base token
        ];
      } else {
        // Neither token is base currency, swap to both (rare case)
        swapResults = await Promise.all([
          this.swapToToken(baseCurrency, poolInfo.tokenA.symbol, splitAmount, customMints),
          this.swapToToken(baseCurrency, poolInfo.tokenB.symbol, splitAmount, customMints)
        ]);
      }
      
      return {
        success: true,
        tokenA: {
          symbol: poolInfo.tokenA.symbol,
          mint: poolInfo.tokenA.mint,
          amount: swapResults[0].outputAmount,
          decimals: poolInfo.tokenA.decimals,
          usdValue: splitAmount // Track USD value
        },
        tokenB: {
          symbol: poolInfo.tokenB.symbol, 
          mint: poolInfo.tokenB.mint,
          amount: swapResults[1].outputAmount,
          decimals: poolInfo.tokenB.decimals,
          usdValue: splitAmount, // Track USD value
          actualTokens: swapResults[1].outputAmount / Math.pow(10, poolInfo.tokenB.decimals) // Actual token count
        },
        transactions: [
          ...swapResults[0].transactions,
          ...swapResults[1].transactions
        ]
      };
      
    } catch (error) {
      logger.error('Failed to split base asset:', error);
      throw error;
    }
  }

  /**
   * Get token information for a Meteora pool including decimals
   * @param {string} poolAddress 
   * @param {string} pair - Optional pair like "PUMP/USDC" to help identify tokens
   * @param {object} tokenMints - Optional token mints from frontend {tokenXMint, tokenYMint}
   * @returns {Promise<object>}
   */
  async getPoolTokens(poolAddress, pair = null, tokenMints = {}) {
    try {
      logger.info(`Getting pool token info for ${poolAddress}`, { pair, tokenMints });
      
      // Import and use Meteora DLMM SDK
      let tokenXMint, tokenYMint;
      
      // Use token mints from frontend if provided
      if (tokenMints.tokenXMint && tokenMints.tokenYMint) {
        tokenXMint = tokenMints.tokenXMint;
        tokenYMint = tokenMints.tokenYMint;
        logger.info('Using token mints provided from frontend:', {
          tokenX: tokenXMint,
          tokenY: tokenYMint
        });
      } else {
        try {
        const meteoraModule = await import('@meteora-ag/dlmm');
        const DLMM = meteoraModule.default || meteoraModule.DLMM;
        
        // Create DLMM instance
        const poolPubkey = new PublicKey(poolAddress);
        const dlmmPool = await DLMM.create(this.connection, poolPubkey);
        
        // Access pool state to get token mints
        // The SDK stores token mints in the lbPair account
        tokenXMint = dlmmPool.lbPair.tokenXMint.toString();
        tokenYMint = dlmmPool.lbPair.tokenYMint.toString();
        
        logger.info('Extracted token mints from Meteora DLMM pool:', {
          tokenX: tokenXMint,
          tokenY: tokenYMint
        });
        } catch (sdkError) {
          logger.warn('Failed to use Meteora SDK, falling back to direct parsing:', sdkError.message);
        
        // Fallback: Try direct account parsing
        const accountInfo = await this.connection.getAccountInfo(new PublicKey(poolAddress));
        if (!accountInfo) {
          throw new Error(`Pool account not found: ${poolAddress}`);
        }
        
          // If we can't extract token mints from the pool, throw an error
          throw new Error('Unable to extract token mints from pool. Please provide tokenXMint and tokenYMint from frontend.');
        }
      }
      
      // Get token metadata for both tokens
      const [tokenXInfo, tokenYInfo] = await Promise.all([
        this.getTokenInfo(tokenXMint),
        this.getTokenInfo(tokenYMint)
      ]);
      
      // If we have a pair, try to match tokens by known mints
      if (pair) {
        const [token0Symbol, token1Symbol] = pair.split('/');
        
        // Use the pair to assign symbols directly
        tokenXInfo.symbol = token0Symbol;
        tokenYInfo.symbol = token1Symbol;
        
        logger.info('Assigned symbols based on pair:', {
          tokenX: { symbol: tokenXInfo.symbol, mint: tokenXInfo.mint },
          tokenY: { symbol: tokenYInfo.symbol, mint: tokenYInfo.mint }
        });
      }
      
      return {
        tokenA: tokenXInfo,
        tokenB: tokenYInfo
      };
      
    } catch (error) {
      logger.error('Failed to get pool token information:', error.message);
      throw new Error(`Failed to get pool token information for ${poolAddress}: ${error.message}`);
    }
  }

  /**
   * Swap from one token to another using Jupiter API v1 flow with progressive slippage retry
   * @param {string} fromToken - Source token symbol
   * @param {string} toToken - Destination token symbol  
   * @param {number} amount - Amount in USD
   * @param {object} customMints - Optional custom mint addresses for tokens
   * @returns {Promise<object>}
   */
  async swapToToken(fromToken, toToken, amount, customMints = {}) {
    try {
      if (fromToken === toToken) {
        logger.info(`No swap needed: ${fromToken} to ${toToken}`);
        return {
          outputAmount: amount,
          transactions: []
        };
      }

      logger.info(`Swapping ${amount} USD worth of ${fromToken} to ${toToken}`);
      
      // Use custom mints provided
      const fromMint = customMints[fromToken];
      const toMint = customMints[toToken];
      
      if (!fromMint || !toMint) {
        throw new Error(`Token mint addresses not provided for: ${fromToken} or ${toToken}. Please provide mint addresses.`);
      }
      
      logger.info('Using token mints for swap:', {
        fromToken,
        fromMint,
        toToken,
        toMint,
        isCustomFrom: !!customMints[fromToken],
        isCustomTo: !!customMints[toToken]
      });

      // Get token decimals for proper conversion
      const fromDecimals = await this.getTokenDecimalsFromMint(fromMint);
      const inputAmount = Math.floor(amount * Math.pow(10, fromDecimals));
      
      // Check wallet balance before attempting swap
      if (!this.wallet) {
        // Just get quote if no wallet
        const quoteResponse = await this.getMarketOrderQuote(fromMint, toMint, inputAmount, 100);
        logger.warn('No wallet configured - returning market order quote only');
        return {
          outputAmount: parseInt(quoteResponse.outAmount),
          quote: quoteResponse,
          transactions: []
        };
      }
      
      // Check wallet balance for the source token
      if (fromToken !== 'SOL') {
        // For SPL tokens, check token account balance
        const { getAssociatedTokenAddress } = await import('@solana/spl-token');
        const tokenATA = await getAssociatedTokenAddress(
          new PublicKey(fromMint),
          this.wallet.publicKey
        );
        
        try {
          const tokenBalance = await this.connection.getTokenAccountBalance(tokenATA);
          const balance = parseInt(tokenBalance.value.amount);
          const decimals = parseInt(tokenBalance.value.decimals);
          
          if (balance < inputAmount) {
            const required = inputAmount / Math.pow(10, decimals);
            const current = balance / Math.pow(10, decimals);
            throw new Error(`Insufficient ${fromToken} balance. Required: ${required.toFixed(6)} ${fromToken}, Available: ${current.toFixed(6)} ${fromToken}. Please fund wallet ${this.wallet.publicKey.toString()} with at least ${required.toFixed(6)} ${fromToken}`);
          }
          
          logger.info(` Sufficient ${fromToken} balance: ${(balance / Math.pow(10, decimals)).toFixed(6)} ${fromToken}`);
        } catch (error) {
          if (error.message?.includes('could not find account')) {
            throw new Error(`No ${fromToken} token account found. Please fund wallet ${this.wallet.publicKey.toString()} with ${fromToken} first`);
          }
          throw error;
        }
      } else {
        // For SOL, check native balance
        const balance = await this.connection.getBalance(this.wallet.publicKey);
        if (balance < inputAmount) {
          const required = inputAmount / 1e9;
          const current = balance / 1e9;
          throw new Error(`Insufficient SOL balance. Required: ${required.toFixed(6)} SOL, Available: ${current.toFixed(6)} SOL. Please fund wallet ${this.wallet.publicKey.toString()} with at least ${required.toFixed(6)} SOL`);
        }
        logger.info(` Sufficient SOL balance: ${(balance / 1e9).toFixed(6)} SOL`);
      }
      
      // Progressive slippage retry - start with 0.5%, then 1%, then 3%, max 5%
      const slippageValues = [50, 100, 300, 500]; // in basis points (0.5%, 1%, 3%, 5%)
      let lastError = null;
      
      for (const slippageBps of slippageValues) {
        try {
          logger.info(`Retry Attempting swap with ${slippageBps / 100}% slippage...`);
          
          // Step 1: Get market order quote from Jupiter API
          logger.info('Stats: Step 1: Getting market order quote from Jupiter...');
          const quoteResponse = await this.getMarketOrderQuote(fromMint, toMint, inputAmount, slippageBps);
          logger.info(' Quote received:', {
            inputAmount: quoteResponse.inAmount,
            outputAmount: quoteResponse.outAmount,
            priceImpact: quoteResponse.priceImpactPct,
            routes: quoteResponse.routePlan?.length || 0,
            slippage: `${slippageBps / 100}%`
          });
          
          // Step 2: Build swap transaction using Jupiter API
          logger.info(' Step 2: Building swap transaction...');
          const swapTransaction = await this.buildSwapTransaction(quoteResponse, this.wallet.publicKey.toString());
          logger.info(' Swap transaction built successfully');
          
          // Step 3: Send swap transaction using local RPC (as recommended by docs)
          logger.info(' Step 3: Sending swap transaction...');
          const signature = await this.sendSwapTransactionLocal(swapTransaction);
          logger.info(' Swap transaction sent:', { signature });
          
          return {
            outputAmount: parseInt(quoteResponse.outAmount),
            quote: quoteResponse,
            signature: signature,
            transactions: [signature],
            slippageUsed: slippageBps / 100 // Return the successful slippage percentage
          };
          
        } catch (error) {
          lastError = error;
          
          // Check if error is related to slippage
          if (error.message?.includes('slippage') || 
              error.message?.includes('price impact') || 
              error.message?.includes('Transaction failed') ||
              error.message?.includes('insufficient')) {
            logger.warn(`Warning: Swap failed with ${slippageBps / 100}% slippage: ${error.message}`);
            
            // If this was the last attempt, throw the error
            if (slippageBps === slippageValues[slippageValues.length - 1]) {
              throw new Error(`Swap failed even with maximum slippage of ${slippageBps / 100}%: ${error.message}`);
            }
            
            // Otherwise, continue to next slippage value
            logger.info(`Retry Retrying with higher slippage...`);
            continue;
          }
          
          // If error is not slippage-related, throw immediately
          throw error;
        }
      }
      
      // Should not reach here, but just in case
      throw lastError || new Error('Swap failed with all slippage attempts');
      
    } catch (error) {
      logger.error(`Swap failed ${fromToken} to ${toToken}:`, error);
      throw error;
    }
  }

  /**
   * Get market order quote from Jupiter API - Step 1
   * This method uses the new lite-api endpoint for better performance
   * @param {string} inputMint - Input token mint address
   * @param {string} outputMint - Output token mint address
   * @param {number} amount - Amount to swap (in raw integer amount)
   * @param {number} slippageBps - Slippage in basis points
   * @returns {Promise<object>}
   */
  async getMarketOrderQuote(inputMint, outputMint, amount, slippageBps = 100) {
    try {
      const params = new URLSearchParams({
        inputMint,
        outputMint,
        amount: amount.toString(),
        slippageBps: slippageBps.toString()
      });

      logger.debug('Getting quote with params:', {
        inputMint,
        outputMint,
        amount: amount.toString(),
        slippageBps
      });

      const response = await fetch(`${JUPITER_MARKET_QUOTE_API_URL}?${params}`);
      
      // Check if response is text (error message) rather than JSON
      const contentType = response.headers.get('content-type');
      if (!contentType || !contentType.includes('application/json')) {
        const text = await response.text();
        throw new Error(text || `Failed to get quote: ${response.status}`);
      }
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || `Failed to get quote: ${response.status}`);
      }

      return data;
    } catch (error) {
      logger.error('Jupiter quote error:', error);
      throw error;
    }
  }

  /**
   * Build swap transaction using Jupiter API - Step 2
   * @param {object} quoteResponse - Quote response from getQuoteV1
   * @param {string} userPublicKey - User's public key
   * @returns {Promise<object>}
   */
  async buildSwapTransaction(quoteResponse, userPublicKey) {
    try {
      const requestBody = {
        quoteResponse,
        userPublicKey,
        dynamicComputeUnitLimit: true,
        prioritizationFeeLamports: "auto" // Use auto for automatic priority fee calculation
      };

      logger.debug('Building swap transaction with:', {
        userPublicKey,
        inputAmount: quoteResponse.inputAmount,
        outputAmount: quoteResponse.outputAmount
      });

      const response = await fetch(JUPITER_SWAP_API_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(requestBody)
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || `Failed to build swap transaction: ${response.status}`);
      }

      return data;
    } catch (error) {
      logger.error('Jupiter build swap transaction error:', error);
      throw error;
    }
  }

  /**
   * Send swap transaction using local RPC - Step 3 (Recommended by Jupiter docs)
   * @param {object} swapData - Swap data from buildSwapTransaction
   * @returns {Promise<string>} Transaction signature
   */
  async sendSwapTransactionLocal(swapData) {
    try {
      if (!this.wallet) {
        throw new Error('Wallet not configured for executing swaps');
      }

      // Check wallet balance before attempting swap
      const balance = await this.connection.getBalance(this.wallet.publicKey);
      const balanceSOL = balance / 1e9;
      
      // Need at least 1.1 SOL (1 SOL for USDC ATA rent + 0.1 SOL for transaction fees)
      const minRequiredSOL = 1.1;
      
      if (balanceSOL < minRequiredSOL) {
        const deficit = minRequiredSOL - balanceSOL;
        logger.error(`Error: Insufficient SOL balance for swap`, {
          currentBalance: balanceSOL,
          requiredBalance: minRequiredSOL,
          deficit: deficit,
          walletAddress: this.wallet.publicKey.toString(),
          message: `Need to add ${deficit.toFixed(3)} SOL to wallet for USDC token account creation and fees`
        });
        throw new Error(`Insufficient SOL balance: ${balanceSOL.toFixed(3)} SOL, need ${minRequiredSOL} SOL (deficit: ${deficit.toFixed(3)} SOL). Please add SOL to wallet ${this.wallet.publicKey.toString()}`);
      }

      logger.info(` Sufficient SOL balance: ${balanceSOL.toFixed(3)} SOL`);

      // Deserialize transaction
      const transaction = VersionedTransaction.deserialize(Buffer.from(swapData.swapTransaction, 'base64'));
      
      // Sign transaction
      transaction.sign([this.wallet]);
      
      // Get latest blockhash for confirmation
      const latestBlockhash = await this.connection.getLatestBlockhash();
      
      // Send transaction using local RPC (as recommended by Jupiter docs)
      const rawTransaction = transaction.serialize();
      const signature = await this.connection.sendRawTransaction(rawTransaction, {
        skipPreflight: false,
        maxRetries: 3,
        preflightCommitment: 'confirmed'
      });
      
      logger.info('Transaction sent, waiting for confirmation...', { signature });
      
      // Confirm transaction
      const confirmation = await this.connection.confirmTransaction({
        signature,
        blockhash: latestBlockhash.blockhash,
        lastValidBlockHeight: swapData.lastValidBlockHeight || latestBlockhash.lastValidBlockHeight
      }, 'confirmed');
      
      if (confirmation.value.err) {
        throw new Error(`Transaction failed: ${JSON.stringify(confirmation.value.err)}`);
      }
      
      logger.info(' Jupiter swap executed successfully:', signature);
      logger.info(`Checking View on Solscan: https://solscan.io/tx/${signature}`);
      
      return signature;
      
    } catch (error) {
      logger.error('Failed to send swap transaction:', error);
      throw error;
    }
  }

  /**
   * Get token decimals from mint address
   * @param {string} mintAddress - Token mint address
   * @returns {Promise<number>} Token decimals
   */
  async getTokenDecimalsFromMint(mintAddress) {
    try {
      // Fetch decimals from chain
      const mintInfo = await this.connection.getParsedAccountInfo(new PublicKey(mintAddress));
      if (mintInfo.value?.data?.parsed?.info?.decimals !== undefined) {
        return mintInfo.value.data.parsed.info.decimals;
      }
      
      // Default to 9 if unable to determine
      logger.warn(`Unable to determine decimals for mint ${mintAddress}, defaulting to 9`);
      return 9;
      
    } catch (error) {
      logger.warn(`Error getting decimals for mint ${mintAddress}:`, error.message);
      return 9; // Default fallback
    }
  }

  /**
   * Get token information including symbol, decimals from mint address
   * @param {string} mintAddress - Token mint address
   * @returns {Promise<object>} Token info with symbol, mint, decimals
   */
  async getTokenInfo(mintAddress) {
    try {
      // Fetch token info from chain
      const mintInfo = await this.connection.getParsedAccountInfo(new PublicKey(mintAddress));
      const decimals = mintInfo.value?.data?.parsed?.info?.decimals || 9;
      
      // Try to get token symbol from Jupiter API
      try {
        const response = await fetch(`https://token.jup.ag/token/${mintAddress}`);
        if (response.ok) {
          const tokenData = await response.json();
          logger.info(` Fetched token metadata from Jupiter for ${mintAddress}:`, {
            symbol: tokenData.symbol,
            name: tokenData.name,
            decimals: decimals
          });
          return {
            symbol: tokenData.symbol || 'UNKNOWN',
            mint: mintAddress,
            decimals: decimals
          };
        }
      } catch (e) {
        logger.warn(`Failed to fetch token metadata from Jupiter: ${e.message}`);
      }
      
      // Fallback - use shortened mint address as symbol
      return {
        symbol: mintAddress.slice(0, 4).toUpperCase(),
        mint: mintAddress,
        decimals: decimals
      };
      
    } catch (error) {
      logger.error(`Error getting token info for ${mintAddress}:`, error);
      return {
        symbol: 'UNKNOWN',
        mint: mintAddress,
        decimals: 9
      };
    }
  }

  // Legacy methods kept for backward compatibility
  async getQuote(inputMint, outputMint, amount, slippageBps = 500) {
    return this.getMarketOrderQuote(inputMint, outputMint, amount, slippageBps);
  }
  
  async getQuoteV1(inputMint, outputMint, amount, slippageBps = 100) {
    // Redirect to new method name
    return this.getMarketOrderQuote(inputMint, outputMint, amount, slippageBps);
  }

  async getSwapTransaction(quoteResponse, userPublicKey, wrapUnwrapSOL = true) {
    return this.buildSwapTransaction(quoteResponse, userPublicKey);
  }

  /**
   * Create a limit order on Jupiter
   * @param {object} params - Order parameters
   * @param {string} params.inputMint - Input token mint address
   * @param {string} params.outputMint - Output token mint address
   * @param {string} params.makingAmount - Amount of input token to sell (in raw units)
   * @param {string} params.takingAmount - Amount of output token to receive (in raw units)
   * @param {string} params.maker - Maker wallet public key (optional, defaults to wallet)
   * @param {string} params.payer - Payer wallet public key (optional, defaults to wallet)
   * @param {number} params.expiredAt - Unix timestamp for order expiration (optional)
   * @param {number} params.feeBps - Fee in basis points (optional, requires referral account)
   * @param {string} params.computeUnitPrice - Priority fee ("auto" or specific amount)
   * @param {string} params.feeAccount - Referral token account (optional)
   * @param {boolean} params.wrapAndUnwrapSol - Whether to wrap/unwrap SOL (default: true)
   * @returns {Promise<object>} Order creation result with order ID and transaction
   */
  async createLimitOrder(params) {
    try {
      if (!this.wallet) {
        throw new Error('Wallet not configured for creating limit orders');
      }

      const {
        inputMint,
        outputMint,
        makingAmount,
        takingAmount,
        maker = this.wallet.publicKey.toString(),
        payer = this.wallet.publicKey.toString(),
        expiredAt,
        feeBps,
        computeUnitPrice = "auto",
        feeAccount,
        wrapAndUnwrapSol = true
      } = params;

      logger.info('Creating Jupiter limit order:', {
        inputMint,
        outputMint,
        makingAmount,
        takingAmount,
        maker,
        computeUnitPrice
      });

      const requestBody = {
        inputMint,
        outputMint,
        maker,
        payer,
        params: {
          makingAmount: makingAmount.toString(),
          takingAmount: takingAmount.toString()
        },
        computeUnitPrice,
        wrapAndUnwrapSol
      };

      // Add optional parameters
      if (expiredAt) {
        requestBody.params.expiredAt = expiredAt.toString();
      }
      if (feeBps) {
        requestBody.params.feeBps = feeBps.toString();
      }
      if (feeAccount) {
        requestBody.feeAccount = feeAccount;
      }

      const response = await fetch(JUPITER_LIMIT_CREATE_ORDER_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(requestBody)
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || `Failed to create limit order: ${response.status}`);
      }

      logger.info(' Limit order created successfully:', {
        order: data.order,
        requestId: data.requestId
      });

      return data;
    } catch (error) {
      logger.error('Failed to create Jupiter limit order:', error);
      throw error;
    }
  }

  /**
   * Execute a signed limit order transaction
   * @param {string} signedTransaction - Base64 encoded signed transaction
   * @param {string} requestId - Request ID from createLimitOrder response
   * @returns {Promise<object>} Execution result with signature and status
   */
  async executeLimitOrder(signedTransaction, requestId) {
    try {
      logger.info('Executing Jupiter limit order:', { requestId });

      const response = await fetch(JUPITER_LIMIT_EXECUTE_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          signedTransaction,
          requestId
        })
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || `Failed to execute limit order: ${response.status}`);
      }

      logger.info(' Limit order executed:', {
        signature: data.signature,
        status: data.status
      });

      return data;
    } catch (error) {
      logger.error('Failed to execute Jupiter limit order:', error);
      throw error;
    }
  }

  /**
   * Sign and execute a limit order
   * @param {object} createOrderResponse - Response from createLimitOrder
   * @returns {Promise<object>} Execution result
   */
  async signAndExecuteLimitOrder(createOrderResponse) {
    try {
      if (!this.wallet) {
        throw new Error('Wallet not configured for signing transactions');
      }

      const { transaction, requestId } = createOrderResponse;

      // Deserialize and sign the transaction
      const tx = VersionedTransaction.deserialize(Buffer.from(transaction, 'base64'));
      tx.sign([this.wallet]);

      // Serialize the signed transaction
      const signedTransaction = Buffer.from(tx.serialize()).toString('base64');

      // Execute the order
      return await this.executeLimitOrder(signedTransaction, requestId);
    } catch (error) {
      logger.error('Failed to sign and execute limit order:', error);
      throw error;
    }
  }

  /**
   * Cancel a limit order
   * @param {string} orderAddress - Order address to cancel
   * @param {string} maker - Maker wallet public key (optional, defaults to wallet)
   * @param {string} computeUnitPrice - Priority fee ("auto" or specific amount)
   * @returns {Promise<object>} Cancellation transaction
   */
  async cancelLimitOrder(orderAddress, maker = null, computeUnitPrice = "auto") {
    try {
      if (!this.wallet && !maker) {
        throw new Error('Wallet not configured and no maker address provided');
      }

      const makerAddress = maker || this.wallet.publicKey.toString();

      logger.info('Cancelling Jupiter limit order:', {
        order: orderAddress,
        maker: makerAddress
      });

      const response = await fetch(JUPITER_LIMIT_CANCEL_ORDER_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          maker: makerAddress,
          computeUnitPrice,
          order: orderAddress
        })
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || `Failed to cancel limit order: ${response.status}`);
      }

      logger.info(' Limit order cancellation transaction created:', {
        requestId: data.requestId
      });

      return data;
    } catch (error) {
      logger.error('Failed to cancel Jupiter limit order:', error);
      throw error;
    }
  }

  /**
   * Get limit orders for a user
   * @param {string} userAddress - User wallet address
   * @param {string} orderStatus - "active" or "history" (default: "active")
   * @returns {Promise<object>} Orders data
   */
  async getLimitOrders(userAddress, orderStatus = 'active') {
    try {
      const params = new URLSearchParams({
        user: userAddress,
        orderStatus
      });

      const response = await fetch(`${JUPITER_LIMIT_GET_ORDERS_URL}?${params}`);
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || `Failed to get limit orders: ${response.status}`);
      }

      logger.info(`Found ${data.orders?.length || 0} ${orderStatus} limit orders for user`);

      return data;
    } catch (error) {
      logger.error('Failed to get Jupiter limit orders:', error);
      throw error;
    }
  }

  /**
   * Send a limit order transaction directly (alternative to execute endpoint)
   * @param {object} createOrderResponse - Response from createLimitOrder
   * @returns {Promise<string>} Transaction signature
   */
  async sendLimitOrderTransaction(createOrderResponse) {
    try {
      if (!this.wallet) {
        throw new Error('Wallet not configured for sending transactions');
      }

      const { transaction } = createOrderResponse;

      // Deserialize and sign the transaction
      const tx = VersionedTransaction.deserialize(Buffer.from(transaction, 'base64'));
      tx.sign([this.wallet]);

      // Get latest blockhash
      const blockhashInfo = await this.connection.getLatestBlockhashAndContext({ 
        commitment: "finalized" 
      });

      // Send transaction
      const signature = await this.connection.sendRawTransaction(tx.serialize(), {
        maxRetries: 1,
        skipPreflight: true
      });

      // Confirm transaction
      const confirmation = await this.connection.confirmTransaction({
        signature,
        blockhash: blockhashInfo.value.blockhash,
        lastValidBlockHeight: blockhashInfo.value.lastValidBlockHeight
      }, "finalized");

      if (confirmation.value.err) {
        throw new Error(`Transaction failed: ${JSON.stringify(confirmation.value.err)}`);
      }

      logger.info(' Limit order transaction confirmed:', signature);
      logger.info(`Checking View on Solscan: https://solscan.io/tx/${signature}`);

      return signature;
    } catch (error) {
      logger.error('Failed to send limit order transaction:', error);
      throw error;
    }
  }
}

export default JupiterClient;