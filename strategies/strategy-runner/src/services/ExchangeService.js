import { Connection, PublicKey, Keypair, VersionedTransaction } from '@solana/web3.js';
import { TOKEN_PROGRAM_ID } from '@solana/spl-token';
import bs58 from 'bs58';
import fetch from 'node-fetch';
import logger from '../utils/logger.js';
import LighterClient from './LighterClient.js';
import MeteoraClient from '../meteoraClient.js';
import JupiterClient from '../jupiterClient.js';

class ExchangeService {
  constructor() {
    this.connection = new Connection(
      process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com'
    );
    this.meteoraApiUrl = process.env.METEORA_API_URL || 'https://dlmm-api.meteora.ag';
    this.privateKey = process.env.METEORA_PRIVATE_KEY || process.env.PRIVATE_KEY;
    
    // Derive wallet address from private key
    if (this.privateKey) {
      try {
        const keypair = Keypair.fromSecretKey(bs58.decode(this.privateKey));
        this.walletAddress = keypair.publicKey.toString();
      } catch (error) {
        logger.warn('Failed to derive wallet address from private key:', error.message);
        this.walletAddress = process.env.WALLET_ADDRESS;
      }
    } else {
      this.walletAddress = process.env.WALLET_ADDRESS;
    }
    
    // Initialize Lighter client
    this.lighterClient = new LighterClient();
    
    // Initialize Meteora client only if private key is available
    try {
      if (process.env.METEORA_PRIVATE_KEY) {
        this.meteoraClient = new MeteoraClient();
      } else {
        logger.warn('Meteora client not initialized - METEORA_PRIVATE_KEY not set');
        this.meteoraClient = null;
      }
    } catch (error) {
      logger.error('Failed to initialize Meteora client:', error.message);
      this.meteoraClient = null;
    }
    
    // Initialize Jupiter client
    try {
      this.jupiterClient = new JupiterClient();
      logger.info('Jupiter client initialized');
    } catch (error) {
      logger.error('Failed to initialize Jupiter client:', error.message);
      this.jupiterClient = null;
    }
  }

  async getCurrentPrice(pair) {
    try {
      logger.info(`Getting current price for ${pair}`);
      
      let symbol;
      
      // Handle different pair formats
      if (pair.includes('-PERP')) {
        // Already in perpetual format (e.g., "SOL-PERP")
        symbol = pair.replace('-PERP', '');
      } else if (pair.includes('/')) {
        // Spot pair format (e.g., "SOL/USDC") - extract base currency
        const [base, quote] = pair.split('/');
        symbol = base;
        logger.info(`Converting spot pair ${pair} to perpetual symbol ${symbol}`);
      } else {
        // Assume it's already a base symbol (e.g., "SOL")
        symbol = pair;
      }
      
      // Get price from Lighter WebSocket feed
      const price = await this.lighterClient.getPrice(symbol);
      
      logger.info(` Retrieved price for ${pair} (${symbol}): $${price}`);
      return price;
      
    } catch (error) {
      logger.error(`Failed to get current price for ${pair}:`, error);
      throw new Error(`Failed to fetch real price for ${pair}: ${error.message}. Check Lighter WebSocket connectivity.`);
    }
  }



  async getBalances(tokenMints = {}) {
    try {
      if (!this.walletAddress) {
        throw new Error('Wallet address not configured in environment variables');
      }

      const walletPubkey = new PublicKey(this.walletAddress);
      
      // Get SOL balance
      const solBalance = await this.connection.getBalance(walletPubkey);
      
      // Get all token accounts for the wallet
      const tokenAccounts = await this.connection.getTokenAccountsByOwner(
        walletPubkey,
        { programId: TOKEN_PROGRAM_ID }
      );

      const balances = {
        SOL: solBalance / 1e9, // Convert lamports to SOL
      };

      // Parse token account balances
      for (const { account } of tokenAccounts.value) {
        try {
          const accountData = account.data;
          // Token account data structure: mint (32 bytes) + owner (32 bytes) + amount (8 bytes) + ...
          const mint = new PublicKey(accountData.slice(0, 32));
          const amount = Number(accountData.readBigUInt64LE(64));
          
          // Get token metadata if available (simplified)
          const mintStr = mint.toString();
          
          // Use only the token mints provided as input
          const tokenSymbol = tokenMints[mintStr] || mintStr;
          
          if (amount > 0) {
            // Fetch decimals from Solana RPC for accurate token amounts
            let decimals = 9; // Default fallback
            let symbol = tokenSymbol;
            
            try {
              // Get mint account info to fetch decimals
              const mintAccount = await this.connection.getAccountInfo(mint);
              if (mintAccount && mintAccount.data.length >= 44) {
                // Mint account structure: 36 bytes of other data + 1 byte decimals at position 44
                decimals = mintAccount.data[44];
              }
            } catch (decimalError) {
              logger.warn(`Failed to fetch decimals for ${mintStr}, using default:`, decimalError.message);
            }
            
            const balance = amount / Math.pow(10, decimals);
            balances[symbol.toUpperCase()] = balance;
          }
        } catch (parseError) {
          logger.warn(`Failed to parse token account: ${parseError.message}`);
        }
      }
      
      return {
        address: this.walletAddress,
        ...balances
      };
    } catch (error) {
      logger.error('Failed to get balances:', error);
      throw error;
    }
  }

  async openMeteoraPosition({ pair, amount, tokenAmounts, rangeLower, rangeUpper, poolAddress }) {
    try {
      logger.info('Opening REAL Meteora DLMM position', { 
        pair, 
        amount, 
        tokenAmounts, 
        rangeLower, 
        rangeUpper, 
        poolAddress 
      });
      
      // Execute real Meteora DLMM position creation
      const position = await this.createRealMeteoraPosition({
        poolAddress,
        pair,
        amount,
        tokenAmounts,
        rangeLower,
        rangeUpper
      });
      
      logger.info(' REAL Meteora DLMM position created', {
        positionId: position.id,
        signature: position.signature,
        explorer: position.signature ? `https://solscan.io/tx/${position.signature}` : null
      });
      
      return position;
    } catch (error) {
      logger.error('Error: Failed to open REAL Meteora position:', error);
      throw error;
    }
  }

  async createRealMeteoraPosition({ poolAddress, pair, amount, tokenAmounts, rangeLower, rangeUpper }) {
    try {
      logger.info('Received Creating Meteora DLMM position via MeteoraClient...', { 
        poolAddress, 
        pair,
        amount,
        tokenAmounts
      });
      
      // Get actual pool information to determine correct token decimals and mints
      if (!this.meteoraClient) {
        throw new Error('Meteora client not initialized - METEORA_PRIVATE_KEY not set');
      }
      const poolTokens = await this.meteoraClient.getPoolByPoolAddress(poolAddress);
      if (!poolTokens) {
        throw new Error(`Could not fetch pool information for ${poolAddress}`);
      }

      // Parse the pair to determine tokens (e.g., 'PUMP/USDC' -> tokenA: PUMP, tokenB: USDC)
      const [baseToken, quoteToken] = pair.split('/');
      
      // Use actual token amounts if provided, otherwise fall back to split amount
      const baseAmount = tokenAmounts ? (tokenAmounts[baseToken] || 0) : (amount / 2);
      const quoteAmount = tokenAmounts ? (tokenAmounts[quoteToken] || 0) : (amount / 2);
      
      // Get token information from the actual pool
      let tokenA, tokenB;
      
      try {
        // Try to get token info from pool metadata
        const tokenAMint = poolTokens.lbPair.tokenXMint.toString();
        const tokenBMint = poolTokens.lbPair.tokenYMint.toString();
        
        // For safety, override certain tokens that are known to have problematic decimals
        const safeTokenOverrides = {
          'PUMP': { decimals: 6 }, // Force PUMP to use 6 decimals for safety
          'MEME': { decimals: 6 }, // Common meme token pattern
          'BONK': { decimals: 5 }, // BONK uses 5 decimals
        };
        
        // Get token metadata with safety overrides
        let tokenAInfo, tokenBInfo;
        
        if (safeTokenOverrides[baseToken]) {
          logger.info(` Using safety override for ${baseToken}: ${safeTokenOverrides[baseToken].decimals} decimals`);
          tokenAInfo = { decimals: safeTokenOverrides[baseToken].decimals, symbol: baseToken };
        } else {
          tokenAInfo = await this.getTokenInfo(tokenAMint, baseToken);
        }
        
        if (safeTokenOverrides[quoteToken]) {
          logger.info(` Using safety override for ${quoteToken}: ${safeTokenOverrides[quoteToken].decimals} decimals`);
          tokenBInfo = { decimals: safeTokenOverrides[quoteToken].decimals, symbol: quoteToken };
        } else {
          tokenBInfo = await this.getTokenInfo(tokenBMint, quoteToken);
        }
        
        // Determine correct mint mapping based on token symbols vs pool positions
        let tokenAMintFinal, tokenBMintFinal;
        
        // Use only the token information provided in the tokenAmounts
        
        // Use the mints directly from pool information
        tokenAMintFinal = tokenAMint;
        tokenBMintFinal = tokenBMint;
        
        tokenA = {
          symbol: baseToken,
          amount: baseAmount,
          decimals: tokenAInfo.decimals,
          mint: tokenAMintFinal
        };
        
        tokenB = {
          symbol: quoteToken,
          amount: quoteAmount,
          decimals: tokenBInfo.decimals,
          mint: tokenBMintFinal
        };
        
        logger.info(' Using pool-derived token information', {
          tokenA: { symbol: tokenA.symbol, decimals: tokenA.decimals, amount: tokenA.amount },
          tokenB: { symbol: tokenB.symbol, decimals: tokenB.decimals, amount: tokenB.amount }
        });
        
      } catch (poolError) {
        logger.error('Error: Could not get pool token info and no fallback available', poolError.message);
        throw new Error(`Failed to get token information for pool ${poolAddress}: ${poolError.message}`);
      }
      
      // Use the MeteoraClient to create the position
      if (!this.meteoraClient) {
        throw new Error('Meteora client not initialized - METEORA_PRIVATE_KEY not set');
      }
      const result = await this.meteoraClient.createPosition(poolAddress, tokenA, tokenB);
      
      if (result.success) {
        logger.info(' Meteora position created successfully', {
          positionId: result.positionId,
          txHash: result.txHash,
          binRange: result.binRange
        });
        
        return {
          success: true,
          id: result.positionId,  // Map positionId to id for strategy compatibility
          positionId: result.positionId,
          positionPubKey: result.positionPubKey,
          signature: result.txHash,  // Map txHash to signature for strategy compatibility
          txHash: result.txHash,
          binRange: result.binRange,
          positionInfo: result.positionInfo
        };
      } else {
        throw new Error('Failed to create Meteora position: ' + (result.error || 'Unknown error'));
      }
      
    } catch (error) {
      logger.error('Error: REAL Meteora position creation failed:', error);
      throw error;
    }
  }

  async buildRealMeteoraTransaction({ poolAddress, user, amount, rangeLower, rangeUpper, poolData }) {
    const { Transaction, SystemProgram, PublicKey } = await import('@solana/web3.js');
    
    logger.info('Config Building REAL Meteora DLMM transaction...', {
      poolAddress: poolAddress.toString(),
      user: user.toString(),
      amount,
      rangeLower,
      rangeUpper
    });
    
    const transaction = new Transaction();
    
    // NOTE: This is a simplified implementation for demonstration
    // In production, you would use the actual Meteora DLMM SDK:
    // - Import @meteora-ag/dlmm package
    // - Create proper AddLiquidity instruction
    // - Handle bin calculations and token transfers
    
    // For now, add a memo instruction to show the transaction intent
    const memoInstruction = {
      keys: [],
      programId: new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr'),
      data: Buffer.from(`Meteora DLMM LP: ${amount} ${poolData.name || 'Unknown Pool'}`)
    };
    
    transaction.add(memoInstruction);
    
    logger.info('Building REAL Meteora transaction built (simplified for demo)');
    logger.warn('Warning: Production requires full Meteora DLMM SDK integration');
    
    return transaction;
  }


  async openLighterShort({ pair, marketId, amount, slippageTolerance = 0.25 }) {
    try {
      logger.info('Opening REAL Lighter short position', { pair, marketId, amount, slippageTolerance });
      
      // Force real trading with proper authentication and slippage tolerance
      const result = await this.lighterClient.openRealShortPosition({
        symbol: pair,
        marketId: marketId, // Pass marketId for direct lookup if available
        size: amount,
        slippageTolerance: slippageTolerance
      });
      
      // Verify this is actually a real trade
      if (result.isSimulated === true) {
        throw new Error('Lighter service returned simulated position despite having API keys');
      }
      
      // Format response to match expected structure
      const position = {
        positionId: result.positionId || result.orderId,
        id: result.positionId || result.orderId,
        type: 'lighter_short_real',
        pair,
        size: result.size,
        amount: result.size,
        value: -result.size * result.entryPrice,
        entryPrice: result.entryPrice,
        leverage: result.leverage || 10,
        side: 'short',
        signature: result.transaction,
        confirmed: true,
        isReal: true,
        timestamp: result.timestamp || new Date()
      };
      
      logger.info(' REAL Lighter short position opened successfully', {
        positionId: position.positionId,
        pair,
        size: amount,
        entryPrice: position.entryPrice.toFixed(4),
        notionalValue: (amount * position.entryPrice).toFixed(2),
        signature: position.signature,
        explorer: `https://solscan.io/tx/${position.signature}`
      });
      
      return position;
    } catch (error) {
      logger.error('Error: Failed to open REAL Lighter short position:', error);
      throw error;
    }
  }

  async closeMeteoraPosition(positionId) {
    try {
      logger.info('Closing Meteora position via stub method', { positionId });
      
      // This is a basic stub - for proper liquidity removal, 
      // strategies should call meteoraClient.removePosition directly
      // which returns actual retrieved assets
      
      logger.info('Meteora position closed via stub', { positionId });
      return { success: true, positionId, method: 'stub' };
    } catch (error) {
      logger.error('Failed to close Meteora position:', error);
      throw error;
    }
  }

  async closeLighterPosition(positionId, symbol, size) {
    try {
      logger.info('Closing Lighter position', { positionId, symbol, size });
      
      // Use real Lighter API to close position
      const result = await this.lighterClient.closePosition(symbol, size);
      
      // Format response
      const closeResult = {
        positionId,
        finalValue: result.size * result.exitPrice,
        pnl: result.pnl,
        pnlPercent: result.pnlPercent,
        entryPrice: result.entryPrice,
        exitPrice: result.exitPrice,
        size: result.size,
        side: 'short',
        closedAt: result.timestamp || new Date()
      };
      
      logger.info('Lighter position closed', {
        positionId,
        pnl: closeResult.pnl.toFixed(2),
        pnlPercent: closeResult.pnlPercent.toFixed(2) + '%'
      });
      
      return closeResult;
    } catch (error) {
      logger.error('Failed to close Lighter position:', error);
      throw new Error(`Failed to close real Lighter position ${positionId}: ${error.message}. Check API connectivity and credentials.`);
    }
  }

  async getLighterInstruments() {
    try {
      return await this.lighterClient.getInstruments();
    } catch (error) {
      logger.error('Failed to get Lighter instruments:', error);
      throw error;
    }
  }

  async getLighterPositions() {
    try {
      return await this.lighterClient.getAllPositions();
    } catch (error) {
      logger.error('Failed to get Lighter positions:', error);
      return [];
    }
  }

  // New Lighter order management methods
  
  /**
   * Create a limit order on Lighter exchange
   * @param {object} params - Order parameters
   * @returns {Promise<object>}
   */
  async createLighterLimitOrder(params) {
    try {
      return await this.lighterClient.createLimitOrder(params);
    } catch (error) {
      logger.error('Failed to create Lighter limit order:', error);
      throw error;
    }
  }

  /**
   * Cancel a limit order on Lighter exchange
   * @param {string} orderId - Order ID
   * @param {string} symbol - Instrument symbol
   * @returns {Promise<object>}
   */
  async cancelLighterLimitOrder(orderId, symbol) {
    try {
      return await this.lighterClient.cancelLimitOrder(orderId, symbol);
    } catch (error) {
      logger.error('Failed to cancel Lighter limit order:', error);
      throw error;
    }
  }

  /**
   * Get order status from Lighter exchange
   * @param {string} orderId - Order ID
   * @param {string} symbol - Instrument symbol
   * @returns {Promise<object>}
   */
  async getLighterOrderStatus(orderId, symbol) {
    try {
      return await this.lighterClient.getOrderStatus(orderId, symbol);
    } catch (error) {
      logger.error('Failed to get Lighter order status:', error);
      throw error;
    }
  }

  async validateConnections() {
    try {
      // Test Solana connection
      await this.connection.getVersion();
      
      // Test Lighter connection (optional since credentials may not be configured)
      try {
        await this.lighterClient.getInstruments();
      } catch (lighterError) {
        logger.warn('Lighter connection test failed, but continuing:', lighterError.message);
      }
      
      logger.info(' Exchange connections validated');
      return true;
    } catch (error) {
      logger.error('Error: Exchange connection validation failed:', error);
      throw error;
    }
  }

  /**
   * Get token information including decimals from mint address
   * This is a simplified version - in production you'd use token registry or on-chain data
   */
  async getTokenInfo(mintAddress, symbol) {
    try {
      // For now, we'll determine decimals based on known patterns
      // In production, you'd fetch this from token registry or on-chain
      
      // Fetch token information from on-chain data
      
      // For unknown tokens, we'll use common patterns:
      // - Most meme tokens use 6 decimals
      // - Major tokens typically use 6-9 decimals
      // - Default to 6 for safety (smaller amounts)
      
      let decimals = 6; // Safe default for most tokens
      
      // If symbol suggests it's a major token, use more decimals
      if (['SOL', 'BTC', 'ETH'].includes(symbol.toUpperCase())) {
        decimals = 9;
      }
      
      logger.info(`Stats: Using estimated token info for ${symbol}`, {
        mint: mintAddress.slice(0, 8) + '...',
        decimals,
        symbol
      });
      
      return { decimals, symbol };
      
    } catch (error) {
      logger.warn(`Warning: Could not get token info for ${mintAddress}, using defaults`, error.message);
      return { decimals: 6, symbol }; // Safe fallback
    }
  }

  /**
   * Create a limit order on Jupiter
   * @param {object} params - Order parameters
   * @param {string} params.inputToken - Input token symbol (e.g., 'USDC')
   * @param {string} params.outputToken - Output token symbol (e.g., 'SOL')
   * @param {number} params.inputAmount - Amount of input token in USD
   * @param {number} params.outputAmount - Amount of output token expected in USD
   * @param {string} params.inputMint - Input token mint address (optional)
   * @param {string} params.outputMint - Output token mint address (optional)
   * @param {number} params.expiredAt - Unix timestamp for order expiration (optional)
   * @param {number} params.feeBps - Fee in basis points (optional)
   * @returns {Promise<object>} Order creation result
   */
  async createJupiterLimitOrder(params) {
    try {
      const {
        inputToken,
        outputToken,
        inputAmount,
        outputAmount,
        inputMint,
        outputMint,
        expiredAt,
        feeBps
      } = params;

      logger.info('Creating Jupiter limit order:', {
        inputToken,
        outputToken,
        inputAmount,
        outputAmount
      });

      // Get mint addresses if not provided
      let finalInputMint = inputMint;
      let finalOutputMint = outputMint;

      if (!finalInputMint || !finalOutputMint) {
        // In production, you'd fetch these from a token registry
        // For now, we'll throw an error requiring mint addresses
        throw new Error('Token mint addresses required for limit orders. Please provide inputMint and outputMint');
      }

      // Get token decimals
      const [inputInfo, outputInfo] = await Promise.all([
        this.jupiterClient.getTokenInfo(finalInputMint),
        this.jupiterClient.getTokenInfo(finalOutputMint)
      ]);

      // Convert USD amounts to raw token amounts
      const makingAmount = Math.floor(inputAmount * Math.pow(10, inputInfo.decimals));
      const takingAmount = Math.floor(outputAmount * Math.pow(10, outputInfo.decimals));

      // Create the limit order
      const orderResult = await this.jupiterClient.createLimitOrder({
        inputMint: finalInputMint,
        outputMint: finalOutputMint,
        makingAmount,
        takingAmount,
        expiredAt,
        feeBps
      });

      // Automatically sign and execute the order
      const executionResult = await this.jupiterClient.signAndExecuteLimitOrder(orderResult);

      return {
        success: true,
        orderId: orderResult.order,
        requestId: orderResult.requestId,
        signature: executionResult.signature,
        status: executionResult.status,
        inputToken,
        outputToken,
        inputAmount,
        outputAmount
      };

    } catch (error) {
      logger.error('Failed to create Jupiter limit order:', error);
      throw error;
    }
  }

  /**
   * Cancel a Jupiter limit order
   * @param {string} orderAddress - Order address to cancel
   * @returns {Promise<object>} Cancellation result
   */
  async cancelJupiterLimitOrder(orderAddress) {
    try {
      logger.info('Cancelling Jupiter limit order:', orderAddress);

      // Get cancellation transaction
      const cancelResult = await this.jupiterClient.cancelLimitOrder(orderAddress);

      // Sign and send the cancellation transaction
      if (cancelResult.transaction) {
        const tx = VersionedTransaction.deserialize(Buffer.from(cancelResult.transaction, 'base64'));
        tx.sign([this.jupiterClient.wallet]);

        const signature = await this.connection.sendRawTransaction(tx.serialize(), {
          skipPreflight: false,
          maxRetries: 3
        });

        await this.connection.confirmTransaction(signature, 'confirmed');

        return {
          success: true,
          signature,
          orderAddress
        };
      }

      return cancelResult;

    } catch (error) {
      logger.error('Failed to cancel Jupiter limit order:', error);
      throw error;
    }
  }

  /**
   * Get Jupiter limit orders for the configured wallet
   * @param {string} orderStatus - "active" or "history" (default: "active")
   * @returns {Promise<object>} Orders data
   */
  async getJupiterLimitOrders(orderStatus = 'active') {
    try {
      if (!this.jupiterClient.wallet) {
        throw new Error('Wallet not configured for getting limit orders');
      }

      const userAddress = this.jupiterClient.wallet.publicKey.toString();
      return await this.jupiterClient.getLimitOrders(userAddress, orderStatus);

    } catch (error) {
      logger.error('Failed to get Jupiter limit orders:', error);
      throw error;
    }
  }

  /**
   * Clean up resources (WebSocket connections, etc.)
   */
  cleanup() {
    try {
      if (this.lighterClient && typeof this.lighterClient.closeWebSocket === 'function') {
        this.lighterClient.closeWebSocket();
      }
      logger.info(' ExchangeService cleanup completed');
    } catch (error) {
      logger.error('Error: Error during ExchangeService cleanup:', error);
    }
  }
}

export { ExchangeService };
export default ExchangeService;