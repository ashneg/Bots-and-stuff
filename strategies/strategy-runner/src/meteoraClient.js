import { Connection, PublicKey, Keypair, Transaction, sendAndConfirmTransaction } from '@solana/web3.js';
import dlmmModule, { autoFillYByStrategy, StrategyType } from '@meteora-ag/dlmm';
const DLMM = dlmmModule.default;
import BN from 'bn.js';
import bs58 from 'bs58';
import logger from './utils/logger.js';

export class MeteoraClient {
  constructor() {
    this.connection = new Connection(process.env.SOLANA_RPC_URL);
    this.privateKey = process.env.METEORA_PRIVATE_KEY;
    
    if (this.privateKey) {
      this.wallet = Keypair.fromSecretKey(bs58.decode(this.privateKey));
      logger.info(`Meteora client initialized with wallet: ${this.wallet.publicKey.toString()}`);
    } else {
      throw new Error('Meteora private key not configured');
    }
    
    this.activePositions = new Map(); // Track positions for monitoring
    this.positionKeypairs = new Map(); // Store position keypairs for closing
  }

  /**
   * Get wallet token balances for SOL and SPL tokens
   * @returns {Promise<object>} Token balances keyed by symbol
   */
  async getWalletTokenBalances() {
    try {
      const balances = {};
      
      // Get SOL balance
      const solBalance = await this.connection.getBalance(this.wallet.publicKey);
      balances['SOL'] = solBalance / 1e9; // Convert lamports to SOL
      
      // Get SPL token balances
      const tokenAccounts = await this.connection.getParsedTokenAccountsByOwner(
        this.wallet.publicKey,
        { programId: new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA') }
      );
      
      // Common token mints to symbols mapping
      const tokenMintToSymbol = {
        'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v': 'USDC',
        'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB': 'USDT',
        // Add more token mappings as needed
      };
      
      for (const account of tokenAccounts.value) {
        const mintAddress = account.account.data.parsed.info.mint;
        const tokenAmount = account.account.data.parsed.info.tokenAmount;
        const symbol = tokenMintToSymbol[mintAddress] || mintAddress.slice(0, 6);
        
        if (tokenAmount.uiAmount > 0) {
          balances[symbol] = tokenAmount.uiAmount;
        }
      }
      
      return balances;
    } catch (error) {
      console.error('Error fetching wallet token balances:', error);
      return {};
    }
  }

  /**
   * Get price range for a pool position
   * @param {string} poolAddress 
   * @returns {Promise<object>}
   */
  async getPoolPriceRange(poolAddress) {
    try {
      const dlmmPool = await DLMM.create(this.connection, new PublicKey(poolAddress));
      const activeBin = await dlmmPool.getActiveBin();
      
      // Calculate ±10% range around current price
      const currentPrice = activeBin.pricePerToken;
      const minPrice = currentPrice * 0.9;
      const maxPrice = currentPrice * 1.1;
      
      return {
        currentPrice,
        minPrice,
        maxPrice,
        activeBinId: activeBin.binId,
        binStep: dlmmPool.lbPair.binStep
      };
    } catch (error) {
      logger.error('Failed to get pool price range:', error);
      throw error;
    }
  }

  /**
   * Check if position is out of range
   * @param {string} poolAddress 
   * @param {object} positionInfo 
   * @returns {Promise<boolean>}
   */
  async isPositionOutOfRange(poolAddress, positionInfo) {
    try {
      const dlmmPool = await DLMM.create(this.connection, new PublicKey(poolAddress));
      const activeBin = await dlmmPool.getActiveBin();
      
      // Check if active bin is within position range
      const isInRange = activeBin.binId >= positionInfo.minBinId && 
                       activeBin.binId <= positionInfo.maxBinId;
      
      logger.info('Position range check:', {
        activeBinId: activeBin.binId,
        positionMinBin: positionInfo.minBinId,
        positionMaxBin: positionInfo.maxBinId,
        isInRange
      });
      
      return !isInRange;
    } catch (error) {
      logger.error('Failed to check position range:', error);
      return false; // Conservative - assume in range if check fails
    }
  }

  async sendTransactionDirect(transaction, signers, description) {
    console.log(`${description} - Sending...`);
    
    // Get fresh blockhash
    const { blockhash, lastValidBlockHeight } = await this.connection.getLatestBlockhash('confirmed');
    
    // Send transaction with immediate confirmation
    const signature = await this.connection.sendTransaction(transaction, signers, {
      skipPreflight: false,
      maxRetries: 0,
      preflightCommitment: 'confirmed'
    });
    
    console.log(`${description} - Transaction sent:`, signature);
    
    // Use a timeout for confirmation to avoid hanging
    const confirmationPromise = this.connection.confirmTransaction({
      signature,
      blockhash,
      lastValidBlockHeight
    }, 'confirmed');
    
    const timeoutPromise = new Promise((_, reject) => {
      setTimeout(() => reject(new Error('Transaction confirmation timeout')), 30000);
    });
    
    const confirmation = await Promise.race([confirmationPromise, timeoutPromise]);
    
    if (confirmation.value.err) {
      throw new Error(`Transaction failed: ${confirmation.value.err}`);
    }
    
    console.log(`${description} - Transaction confirmed:`, signature);
    return signature;
  }

  async sendTransactionWithRetry(transaction, signers, description, maxRetries = 3) {
    let lastError;
    
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        console.log(`${description} - Attempt ${attempt}/${maxRetries}`);
        
        // Get fresh blockhash for each attempt
        const { blockhash, lastValidBlockHeight } = await this.connection.getLatestBlockhash('confirmed');
        
        // Clone transaction to avoid modifying original
        const txClone = transaction.compileMessage ? transaction : Transaction.from(transaction.serialize());
        
        // Update blockhash if it's a Transaction (not VersionedTransaction)
        if (txClone.recentBlockhash !== undefined) {
          txClone.recentBlockhash = blockhash;
        }
        
        // Send transaction
        const signature = await this.connection.sendTransaction(txClone, signers, {
          skipPreflight: false,
          maxRetries: 0, // Handle retries manually
          preflightCommitment: 'confirmed'
        });
        
        console.log(`${description} - Transaction sent:`, signature);
        
        // Confirm transaction with blockhash validation
        const confirmation = await this.connection.confirmTransaction({
          signature,
          blockhash,
          lastValidBlockHeight
        }, 'confirmed');
        
        if (confirmation.value.err) {
          throw new Error(`Transaction failed: ${confirmation.value.err}`);
        }
        
        console.log(`${description} - Transaction confirmed:`, signature);
        return signature;
        
      } catch (error) {
        console.error(`${description} - Attempt ${attempt} failed:`, error.message);
        lastError = error;
        
        if (attempt < maxRetries) {
          // Wait before retrying (exponential backoff)
          const delay = Math.pow(2, attempt) * 1000;
          console.log(`Retrying in ${delay}ms...`);
          await new Promise(resolve => setTimeout(resolve, delay));
        }
      }
    }
    
    throw new Error(`${description} failed after ${maxRetries} attempts. Last error: ${lastError.message}`);
  }

  async getPoolByPoolAddress(poolAddress) {
    try {
      const dlmmPool = await DLMM.create(this.connection, new PublicKey(poolAddress));
      return dlmmPool;
    } catch (error) {
      console.error('Error fetching pool:', error);
      return null;
    }
  }

  async findPoolsByMints(baseMint, quoteMint) {
    try {
      // Fetch all DLMM pairs
      // Note: In production, you'd want to use an indexer or API to find pools efficiently
      // For now, we'll return empty array and rely on user providing pool address
      console.log('Finding pools for', baseMint, quoteMint);
      
      // TODO: Implement proper pool discovery using:
      // - Meteora API endpoint
      // - On-chain program account filtering
      // - Or require pool address to be provided
      
      return [];
    } catch (error) {
      console.error('Error finding pools:', error);
      return [];
    }
  }

  /**
   * Create a new DLMM position with split assets using the proper TOTAL_RANGE_INTERVAL pattern
   * @param {string} poolAddress 
   * @param {object} tokenA 
   * @param {object} tokenB 
   * @param {object} options - Additional options like tightRange for testing
   * @returns {Promise<object>}
   */
  async createPosition(poolAddress, tokenA, tokenB, options = {}) {
    try {
      logger.info('Creating Meteora DLMM position', { poolAddress, tokenA, tokenB });
      
      // Check wallet balances before creating position
      const balances = await this.getWalletTokenBalances();
      logger.info('Current wallet balances:', balances);
      
      const dlmmPool = await DLMM.create(this.connection, new PublicKey(poolAddress));
      
      // Get active bin
      const activeBin = await dlmmPool.getActiveBin();
      
      // Create position keypair - store for future reference
      const newBalancePosition = Keypair.generate();
      
      // Always use 69 bins total (34 bins on each side of active bin)
      const TOTAL_RANGE_INTERVAL = 34; // 34 bins on each side for 69 total bins
      logger.info('Stats: Creating position with 69 bins total');
      
      const minBinId = activeBin.binId - TOTAL_RANGE_INTERVAL;
      const maxBinId = activeBin.binId + TOTAL_RANGE_INTERVAL;
      
      // Determine which token to use as the constraint
      // Use USDC as constraint since it's usually the limiting factor
      let totalXAmount, totalYAmount;
      
      if (tokenB.symbol === 'USDC') {
        // TokenB is USDC, use it as constraint (totalYAmount)
        totalYAmount = new BN(Math.floor(tokenB.amount * Math.pow(10, tokenB.decimals)).toString());
        
        // Calculate required tokenA amount
        const { autoFillXByStrategy } = await import('@meteora-ag/dlmm');
        totalXAmount = autoFillXByStrategy(
          activeBin.binId,
          dlmmPool.lbPair.binStep,
          totalYAmount,
          activeBin.xAmount,
          activeBin.yAmount,
          minBinId,
          maxBinId,
          StrategyType.Spot
        );
        
        logger.info(`Using ${tokenB.symbol} as constraint, calculating required ${tokenA.symbol} amount`);
      } else {
        // TokenA is USDC or neither is USDC, use original approach
        totalXAmount = new BN(Math.floor(tokenA.amount * Math.pow(10, tokenA.decimals)).toString());
        
        const { autoFillYByStrategy } = await import('@meteora-ag/dlmm');
        totalYAmount = autoFillYByStrategy(
          activeBin.binId,
          dlmmPool.lbPair.binStep,
          totalXAmount,
          activeBin.xAmount,
          activeBin.yAmount,
          minBinId,
          maxBinId,
          StrategyType.Spot
        );
        
        logger.info('Using tokenA as constraint, calculating required tokenB amount');
      }
      
      logger.info('Position creation parameters:', {
        positionPubKey: newBalancePosition.publicKey.toString(),
        user: this.wallet.publicKey.toString(),
        totalXAmount: totalXAmount.toString(),
        calculatedTotalYAmount: totalYAmount.toString(),
        minBinId,
        maxBinId,
        TOTAL_RANGE_INTERVAL,
        totalBins: (TOTAL_RANGE_INTERVAL * 2) + 1,
        strategyType: StrategyType.Spot
      });
      
      // Create position transaction
      logger.info('Creating position transaction...');
      const createPositionTx = await dlmmPool.initializePositionAndAddLiquidityByStrategy({
        positionPubKey: newBalancePosition.publicKey,
        user: this.wallet.publicKey,
        totalXAmount,
        totalYAmount,
        strategy: {
          maxBinId,
          minBinId,
          strategyType: StrategyType.Spot
        }
      });

      // Send transaction with simple retry for network issues only
      logger.info('Sending position transaction...');
      let txHash;
      const maxRetries = 3;
      let lastError;
      
      for (let attempt = 1; attempt <= maxRetries; attempt++) {
        try {
          logger.info(`Sending transaction - Attempt ${attempt}/${maxRetries}`);
          
          txHash = await sendAndConfirmTransaction(
            this.connection,
            createPositionTx,
            [this.wallet, newBalancePosition]
          );
          
          logger.info('Position created successfully with transaction:', txHash);
          break; // Success, exit retry loop
          
        } catch (error) {
          logger.error(`Transaction send attempt ${attempt} failed:`, error.message);
          lastError = error;
          
          // Try to get transaction logs for debugging
          if (error.logs) {
            logger.error('Transaction logs:', error.logs);
          }
          
          // Check for specific error codes
          if (error.message.includes('Custom:6004')) {
            logger.error('Error 6004: This typically indicates insufficient funds or incorrect amounts. Check token balances and position parameters.');
          } else if (error.message.includes('Custom:6001')) {
            logger.error('Error 6001: Slippage tolerance exceeded. The market price moved too much.');
          } else if (error.message.includes('Custom:6003')) {
            logger.error('Error 6003: Invalid bin range or position parameters.');
          }
          
          // Only retry on network/confirmation errors, not on transaction logic errors
          if (attempt < maxRetries && (
            error.message.includes('timeout') ||
            error.message.includes('network') ||
            error.message.includes('RPC') ||
            error.message.includes('connection')
          )) {
            const delay = 2000 * attempt; // Linear backoff
            logger.info(`Retrying transaction send in ${delay}ms...`);
            await new Promise(resolve => setTimeout(resolve, delay));
          } else {
            // Don't retry on transaction logic errors or final attempt
            throw error;
          }
        }
      }
      
      if (!txHash) {
        throw new Error(`Transaction sending failed after ${maxRetries} attempts. Last error: ${lastError.message}`);
      }

      // Store position info and keypair for monitoring and closing
      const positionInfo = {
        positionId: newBalancePosition.publicKey.toString(),
        poolAddress,
        minBinId,
        maxBinId,
        totalBins: 69, // Always 69 bins (34 on each side + 1 active)
        tokenA,
        tokenB,
        createdAt: new Date(),
        txHash
      };
      
      this.activePositions.set(newBalancePosition.publicKey.toString(), positionInfo);
      this.positionKeypairs.set(newBalancePosition.publicKey.toString(), newBalancePosition);
      
      logger.info('Meteora position created successfully:', positionInfo);

      return {
        success: true,
        txHash,
        positionId: newBalancePosition.publicKey.toString(),
        positionPubKey: newBalancePosition.publicKey,
        binRange: { minBinId, maxBinId, totalBins: 69 }, // Always 69 bins
        positionInfo
      };
    } catch (error) {
      logger.error('Error creating position:', error);
      throw error;
    }
  }

  calculateBinRange(currentPrice, minPrice, maxPrice, binStep, activeBinId) {
    // Always use exactly 69 bins total (34 on each side)
    const totalBins = 69;
    const binsEachSide = 34; // Fixed 34 bins each side
    
    // Calculate bin IDs centered around active bin
    const binIds = [];
    const weights = [];
    
    // Start from 34 bins below active bin
    const startBinId = activeBinId - binsEachSide;
    const endBinId = activeBinId + binsEachSide;
    
    // Equal weight distribution across all bins
    const weightPerBin = Math.floor(10000 / totalBins);
    
    for (let binId = startBinId; binId <= endBinId; binId++) {
      binIds.push(binId);
      weights.push(weightPerBin);
    }
    
    // Adjust last weight to ensure total is exactly 10000
    const totalWeight = weights.reduce((sum, w) => sum + w, 0);
    if (totalWeight < 10000) {
      weights[weights.length - 1] += (10000 - totalWeight);
    }
    
    return { binIds, weights, totalBins };
  }

  async removePosition(poolAddress, positionAddress) {
    try {
      const dlmmPool = await DLMM.create(this.connection, new PublicKey(poolAddress));
      const position = new PublicKey(positionAddress);
      
      console.log('Removing position:', positionAddress);
      console.log('From pool:', poolAddress);
      
      // Get wallet balances before removal to track actual retrieved amounts
      const balancesBefore = await this.getWalletTokenBalances();
      console.log('Trade: Wallet balances before removal:', balancesBefore);
      
      // Get stored position keypair if available
      const storedKeypair = this.positionKeypairs.get(positionAddress);
      if (!storedKeypair) {
        console.warn('Warning: Position keypair not found in storage, position may not be closeable');
      }
      
      // Get user positions
      const { userPositions } = await dlmmPool.getPositionsByUserAndLbPair(
        this.wallet.publicKey
      );
      
      console.log(`User has ${userPositions.length} positions in this pool`);
      console.log('Looking for position:', positionAddress);
      console.log('User positions:', userPositions.map(p => p.publicKey.toString()));
      
      // Find our specific position
      const userPosition = userPositions.find(({ publicKey }) => 
        publicKey.equals(position)
      );
      
      if (!userPosition) {
        throw new Error(`Position ${positionAddress} not found in user positions`);
      }

      // Step 1: Claim all swap fees
      console.log(' Step 1: Claiming swap fees...');
      const claimFeeTxs = await dlmmPool.claimAllSwapFee({
        owner: this.wallet.publicKey,
        positions: userPositions,
      });

      try {
        for (const claimFeeTx of claimFeeTxs) {
          const claimFeeTxHash = await sendAndConfirmTransaction(
            this.connection,
            claimFeeTx,
            [this.wallet]
          );
          console.log(' Claimed fees:', claimFeeTxHash);
          console.log('Transaction explorer:', `https://solscan.io/tx/${claimFeeTxHash}`);
        }
        
        // Wait a bit for state to update
        console.log('Waiting Waiting for state update after fee claim...');
        await new Promise(resolve => setTimeout(resolve, 2000));
        
      } catch (error) {
        console.error('Error: Failed to claim fees:', error);
        // Continue with removal even if fee claim fails
      }

      // Step 2: Remove all liquidity
      console.log(' Step 2: Removing liquidity...');
      
      // Refetch position data after fee claim
      const { userPositions: updatedPositions } = await dlmmPool.getPositionsByUserAndLbPair(
        this.wallet.publicKey
      );
      const updatedPosition = updatedPositions.find(({ publicKey }) => 
        publicKey.equals(position)
      );
      
      if (!updatedPosition) {
        console.log('Warning: Position not found after fee claim - it may have been closed');
        return {
          success: true,
          txHash: 'position_closed_during_fee_claim',
          removedLiquidity: true,
          retrievedAssets: []
        };
      }
      
      const binIdsToRemove = updatedPosition.positionData.positionBinData.map(
        (bin) => bin.binId
      );
      
      console.log(`Found ${binIdsToRemove.length} bins to withdraw from position`);
      console.log('Bin IDs:', binIdsToRemove);
      console.log('From bin:', binIdsToRemove[0], 'To bin:', binIdsToRemove[binIdsToRemove.length - 1]);

      // Use the correct SDK parameters - single BN for bps, not array
      const removeLiquidityTx = await dlmmPool.removeLiquidity({
        position: updatedPosition.publicKey,
        user: this.wallet.publicKey,
        fromBinId: binIdsToRemove[0],
        toBinId: binIdsToRemove[binIdsToRemove.length - 1],
        bps: new BN(100 * 100), // 100% = 10000 basis points
        shouldClaimAndClose: true, // should claim swap fee and close position together
      });

      console.log('Remove liquidity transaction created');
      
      // Send the transaction(s)
      const txsToSend = Array.isArray(removeLiquidityTx) ? removeLiquidityTx : [removeLiquidityTx];
      const signatures = [];
      
      try {
        for (let tx of txsToSend) {
          const removeBalanceLiquidityTxHash = await sendAndConfirmTransaction(
            this.connection,
            tx,
            [this.wallet],
            { skipPreflight: false, preflightCommitment: "confirmed" }
          );
          signatures.push(removeBalanceLiquidityTxHash);
          console.log(' Removed liquidity:', removeBalanceLiquidityTxHash);
        }
      } catch (error) {
        console.error('Error: Failed to remove liquidity:', error);
        throw error;
      }

      // Step 3: Close the position (if not already closed by shouldClaimAndClose)
      // Note: shouldClaimAndClose should handle the position closing, but let's check
      const shouldTryManualClose = false; // Set to true if shouldClaimAndClose isn't working
      
      if (shouldTryManualClose) {
        console.log('Step 3: Closing position...');
        const closePositionTx = await dlmmPool.closePosition({
          owner: this.wallet.publicKey,
          position: position, // Use the original position PublicKey
        });

        try {
          const closePositionTxHash = await sendAndConfirmTransaction(
            this.connection,
            closePositionTx,
            [this.wallet],
            { skipPreflight: false, preflightCommitment: "confirmed" }
          );
          console.log(' Position closed:', closePositionTxHash);
        } catch (error) {
          console.error('Error: Failed to close position:', error);
          // Position removal was successful even if close fails
        }
      }

      // Get wallet balances after removal to calculate actual retrieved amounts
      const balancesAfter = await this.getWalletTokenBalances();
      console.log('Trade: Wallet balances after removal:', balancesAfter);
      
      // Calculate actual retrieved amounts by comparing before/after balances
      const retrievedAssets = [];
      const storedPositionInfo = this.activePositions.get(positionAddress);
      
      if (storedPositionInfo) {
        // Calculate actual retrieved amounts for each token
        const tokenASymbol = storedPositionInfo.tokenA.symbol;
        const tokenBSymbol = storedPositionInfo.tokenB.symbol;
        
        // For token A
        const tokenABefore = balancesBefore[tokenASymbol] || 0;
        const tokenAAfter = balancesAfter[tokenASymbol] || 0;
        const tokenARetrieved = tokenAAfter - tokenABefore;
        
        if (tokenARetrieved > 0) {
          retrievedAssets.push({
            symbol: tokenASymbol,
            amount: tokenARetrieved,
            mint: storedPositionInfo.tokenA.mint
          });
        }
        
        // For token B
        const tokenBBefore = balancesBefore[tokenBSymbol] || 0;
        const tokenBAfter = balancesAfter[tokenBSymbol] || 0;
        const tokenBRetrieved = tokenBAfter - tokenBBefore;
        
        if (tokenBRetrieved > 0) {
          retrievedAssets.push({
            symbol: tokenBSymbol,
            amount: tokenBRetrieved,
            mint: storedPositionInfo.tokenB.mint
          });
        }
        
        console.log(' Actual retrieved amounts:', {
          [tokenASymbol]: tokenARetrieved,
          [tokenBSymbol]: tokenBRetrieved
        });
        
        // Note about rent refunds
        if (tokenASymbol === 'SOL' && tokenARetrieved > storedPositionInfo.tokenA.amount) {
          const rentRefund = tokenARetrieved - storedPositionInfo.tokenA.amount;
          console.log(` Note: Retrieved SOL includes ~${rentRefund.toFixed(4)} SOL rent refund from closed position`);
        }
        
        // Clean up stored data
        this.activePositions.delete(positionAddress);
        this.positionKeypairs.delete(positionAddress);
      }

      console.log(` Position ${positionAddress} successfully removed. Transactions:`, signatures);

      return {
        success: true,
        txHash: signatures[signatures.length - 1],
        removedLiquidity: true,
        retrievedAssets
      };
    } catch (error) {
      console.error('Error removing position:', error);
      throw error;
    }
  }
}

export default MeteoraClient;