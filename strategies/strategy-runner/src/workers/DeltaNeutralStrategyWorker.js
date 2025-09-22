import logger from '../utils/logger.js';
import JupiterClient from '../jupiterClient.js';
import MeteoraClient from '../meteoraClient.js';
import LighterClient from '../services/LighterClient.js';
import PositionMonitor from '../services/PositionMonitor.js';

/**
 * Complete Delta Neutral Strategy Worker
 * Handles the entire strategy lifecycle: swapping, opening positions, monitoring, and rebalancing
 */
export class DeltaNeutralStrategyWorker {
  constructor() {
    this.jupiterClient = new JupiterClient();
    this.meteoraClient = new MeteoraClient();
    this.lighterClient = new LighterClient();
    this.positionMonitor = new PositionMonitor(this.meteoraClient, this.lighterClient);
    
    this.activeStrategies = new Map(); // strategyId -> strategy state
    this.isRunning = false;
    
    logger.info('Delta Neutral Strategy Worker initialized');
  }

  /**
   * Start the strategy worker
   */
  async start() {
    try {
      if (this.isRunning) {
        logger.warn('Strategy worker already running');
        return;
      }

      logger.info('Starting Delta Neutral Strategy Worker...');
      
      // Start position monitoring
      await this.positionMonitor.startMonitoring();
      
      this.isRunning = true;
      logger.info(' Delta Neutral Strategy Worker started');
      
    } catch (error) {
      logger.error('Failed to start strategy worker:', error);
      throw error;
    }
  }

  /**
   * Stop the strategy worker
   */
  async stop() {
    logger.info('Stopping Delta Neutral Strategy Worker...');
    
    this.isRunning = false;
    
    // Stop position monitoring
    this.positionMonitor.stopMonitoring();
    
    // Close all active strategies
    for (const [strategyId, strategy] of this.activeStrategies) {
      try {
        await this.closeStrategy(strategyId, 'Worker shutdown');
      } catch (error) {
        logger.error(`Error closing strategy ${strategyId} during shutdown:`, error);
      }
    }
    
    logger.info('Delta Neutral Strategy Worker stopped');
  }

  /**
   * Execute a complete delta neutral strategy
   * @param {object} params
   * @param {string} params.poolAddress - Meteora DLMM pool address
   * @param {number} params.baseAmount - Base amount in USD
   * @param {string} params.lighterInstrument - Instrument to short on Lighter
   * @param {string} params.baseCurrency - Base currency (default: USDC)
   * @returns {Promise<object>}
   */
  async executeStrategy(params) {
    const strategyId = `strategy_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    
    try {
      logger.info('Starting Executing Delta Neutral Strategy', { strategyId, ...params });
      
      const { poolAddress, baseAmount, lighterInstrument, baseCurrency = 'USDC', tokenXMint, tokenYMint } = params;
      
      // Validate inputs
      this.validateStrategyParams(params);
      
      // Step 1: Split base asset via Jupiter
      logger.info('Step 1: Splitting base asset via Jupiter');
      const tokenMints = tokenXMint && tokenYMint ? { tokenXMint, tokenYMint } : {};
      const splitResult = await this.jupiterClient.splitBaseAsset(poolAddress, baseAmount, baseCurrency, tokenMints);
      
      if (!splitResult.success) {
        throw new Error('Failed to split base asset');
      }
      
      logger.info(' Asset split completed', {
        tokenA: `${splitResult.tokenA.amount} ${splitResult.tokenA.symbol}`,
        tokenB: `${splitResult.tokenB.amount} ${splitResult.tokenB.symbol}`
      });
      
      // Step 2: Open Meteora DLMM position
      logger.info('Step 2: Opening Meteora DLMM position');
      const meteoraResult = await this.meteoraClient.createPosition(
        poolAddress,
        splitResult.tokenA,
        splitResult.tokenB
      );
      
      if (!meteoraResult.success) {
        throw new Error('Failed to create Meteora position');
      }
      
      logger.info(' Meteora position created', {
        positionId: meteoraResult.positionId,
        txHash: meteoraResult.txHash
      });
      
      // Step 3: Calculate hedge amounts and open REAL Lighter short positions
      logger.info('Step 3: Opening REAL Lighter short positions for hedging');
      const hedgeInstruments = this.calculateHedgeAmounts(splitResult, lighterInstrument);
      
      // Open REAL positions using openRealShortPosition
      const lighterPositions = [];
      for (const instrument of hedgeInstruments) {
        try {
          const position = await this.lighterClient.openRealShortPosition(instrument);
          lighterPositions.push(position);
          logger.info(` REAL position opened: ${instrument.symbol} ${instrument.size}`);
        } catch (error) {
          logger.error(`Failed to open REAL position for ${instrument.symbol}:`, error.message);
          throw new Error(`Failed to open real Lighter position for ${instrument.symbol}: ${error.message}. Check API credentials and connectivity.`);
        }
      }
      
      logger.info(' Lighter short positions opened', {
        positions: lighterPositions.map(p => `${p.symbol}: ${p.size} (${p.isSimulated ? 'SIM' : 'REAL'})`)
      });
      
      // Step 4: Set up monitoring
      logger.info('Step 4: Setting up position monitoring');
      const strategyInfo = {
        strategyId,
        poolAddress,
        baseAmount,
        baseCurrency,
        lighterInstrument,
        meteoraPosition: meteoraResult,
        lighterPositions: lighterPositions,
        splitResult,
        status: 'active',
        createdAt: new Date(),
        onPositionOutOfRange: async (id, trigger) => {
          await this.handlePositionOutOfRange(id, trigger);
        }
      };
      
      this.activeStrategies.set(strategyId, strategyInfo);
      this.positionMonitor.addStrategy(strategyInfo);
      
      logger.info(' Strategy monitoring started');
      
      // Step 5: Return strategy details
      const result = {
        success: true,
        strategyId,
        meteoraPosition: {
          positionId: meteoraResult.positionId,
          txHash: meteoraResult.txHash,
          priceRange: meteoraResult.priceRange
        },
        lighterPositions: lighterPositions.map(p => ({
          symbol: p.symbol,
          size: p.size,
          positionId: p.positionId,
          isSimulated: p.isSimulated
        })),
        monitoring: {
          active: true,
          outOfRangeThreshold: '30 seconds'
        },
        jupiter: {
          swapTransactions: splitResult.transactions
        }
      };
      
      logger.info('Success: Delta Neutral Strategy executed successfully', result);
      return result;
      
    } catch (error) {
      logger.error(`Error: Strategy execution failed for ${strategyId}:`, error);
      
      // Cleanup on error
      await this.cleanupFailedStrategy(strategyId, error);
      
      throw error;
    }
  }

  /**
   * Calculate hedge amounts for Lighter positions based on actual swap results
   * @param {object} splitResult 
   * @param {string} lighterInstrument 
   * @returns {Array<object>}
   */
  calculateHedgeAmounts(splitResult, lighterInstrument) {
    const instruments = [];
    
    // For MEME/SOL pairs, we need to hedge both tokens
    const { tokenA, tokenB } = splitResult;
    
    logger.info('Calculating hedge amounts from swap results:', {
      tokenA: `${tokenA.symbol}: ${tokenA.amount} units ($${tokenA.usdValue})`,
      tokenB: `${tokenB.symbol}: ${tokenB.amount} units ($${tokenB.usdValue}) = ${tokenB.actualTokens} tokens`
    });
    
    // Hedge based on actual received amounts - EXACT MATCH
    if (tokenA.symbol === 'SOL') {
      // TokenA is SOL - hedge the EXACT amount received
      const solAmountInUnits = tokenA.actualTokens || (tokenA.amount / Math.pow(10, tokenA.decimals));
      
      instruments.push({
        symbol: 'SOL',
        size: Math.round(solAmountInUnits * 1000) / 1000, // Round to 3 decimals for precision
        reason: `Hedge EXACT ${solAmountInUnits} SOL received from swap (${tokenA.usdValue} USD worth)`
      });
    }
    
    if (tokenB.symbol === 'SOL') {
      // TokenB is SOL - hedge the EXACT amount received  
      const solAmountInUnits = tokenB.actualTokens || (tokenB.amount / Math.pow(10, tokenB.decimals));
      
      instruments.push({
        symbol: 'SOL',
        size: Math.round(solAmountInUnits * 1000) / 1000, // Round to 3 decimals for precision
        reason: `Hedge EXACT ${solAmountInUnits} SOL received from swap (${tokenB.usdValue} USD worth)`
      });
    }
    
    // If neither token is SOL but we're supposed to hedge SOL, use the specified instrument
    if (instruments.length === 0 && lighterInstrument === 'SOL') {
      // Calculate equivalent SOL amount based on USD value
      const totalUsdValue = (tokenA.usdValue || 0) + (tokenB.usdValue || 0);
      const estimatedSolSize = Math.max(0.05, totalUsdValue / 150); // Assuming ~$150 per SOL
      
      instruments.push({
        symbol: 'SOL',
        size: Math.round(estimatedSolSize * 100) / 100,
        reason: `Hedge equivalent of $${totalUsdValue} USD in SOL`
      });
    }
    
    // If specified instrument is different from the tokens, add it based on USD value
    if (lighterInstrument && lighterInstrument !== 'SOL' && 
        lighterInstrument !== tokenA.symbol && lighterInstrument !== tokenB.symbol) {
      
      // Use the larger USD value for hedging
      const hedgeUsdValue = Math.max(tokenA.usdValue || 0, tokenB.usdValue || 0);
      
      instruments.push({
        symbol: lighterInstrument,
        size: hedgeUsdValue / 100, // Rough estimate - $100 per unit
        reason: `Hedge $${hedgeUsdValue} USD worth of ${lighterInstrument}`
      });
    }
    
    // Ensure we have at least one instrument to hedge
    if (instruments.length === 0) {
      instruments.push({
        symbol: lighterInstrument || 'SOL',
        size: 0.05, // Minimum SOL size
        reason: 'Default fallback hedge'
      });
    }
    
    logger.info('Calculated hedge instruments:', instruments);
    return instruments;
  }

  /**
   * Handle when position goes out of range
   * @param {string} strategyId 
   * @param {object} trigger 
   */
  async handlePositionOutOfRange(strategyId, trigger) {
    try {
      logger.warn(`Warning: Position out of range - closing strategy ${strategyId}`, trigger);
      
      await this.closeStrategy(strategyId, 'Position out of range', trigger);
      
    } catch (error) {
      logger.error(`Error handling out of range for ${strategyId}:`, error);
    }
  }

  /**
   * Close a strategy and all its positions
   * @param {string} strategyId 
   * @param {string} reason 
   * @param {object} trigger 
   */
  async closeStrategy(strategyId, reason = 'Manual close', trigger = null) {
    try {
      logger.info(`Closing strategy ${strategyId}`, { reason, trigger });
      
      const strategy = this.activeStrategies.get(strategyId);
      if (!strategy) {
        logger.warn(`Strategy ${strategyId} not found`);
        return;
      }
      
      strategy.status = 'closing';
      
      // Step 1: Close Lighter positions
      logger.info('Closing Lighter positions...');
      const lighterCloseResults = [];
      
      for (const position of strategy.lighterPositions) {
        try {
          const closeResult = await this.lighterClient.closePosition(position.symbol, position.size);
          lighterCloseResults.push(closeResult);
          logger.info(` Closed Lighter position: ${position.symbol}`);
        } catch (error) {
          logger.error(`Failed to close Lighter position ${position.symbol}:`, error);
          lighterCloseResults.push({ error: error.message, symbol: position.symbol });
        }
      }
      
      // Step 2: Close Meteora position
      logger.info('Closing Meteora position...');
      let meteoraCloseResult;
      
      try {
        meteoraCloseResult = await this.meteoraClient.removePosition(
          strategy.poolAddress,
          strategy.meteoraPosition.positionId
        );
        logger.info(' Meteora position closed');
      } catch (error) {
        logger.error('Failed to close Meteora position:', error);
        meteoraCloseResult = { error: error.message };
      }
      
      // Step 3: Swap back to base asset
      logger.info('Swapping back to base asset...');
      let swapBackResult;
      
      try {
        // Check what assets we received from closing Meteora position
        // We need to swap any non-base assets back to the base currency
        if (meteoraCloseResult.success && meteoraCloseResult.retrievedAssets) {
          const baseAssets = [];
          const nonBaseAssets = [];
          
          meteoraCloseResult.retrievedAssets.forEach(asset => {
            if (asset.symbol === strategy.baseCurrency) {
              baseAssets.push(asset);
            } else {
              nonBaseAssets.push(asset);
            }
          });
          
          logger.info('Assets to swap back:', {
            baseAssets: baseAssets.map(a => `${a.amount} ${a.symbol}`),
            nonBaseAssets: nonBaseAssets.map(a => `${a.amount} ${a.symbol}`)
          });
          
          // Swap non-base assets back to base currency
          const swapResults = [];
          for (const asset of nonBaseAssets) {
            if (asset.amount > 0) {
              try {
                const swapResult = await this.jupiterClient.swapToToken(
                  asset.symbol,
                  strategy.baseCurrency,
                  asset.amount
                );
                swapResults.push({
                  from: `${asset.amount} ${asset.symbol}`,
                  to: `${swapResult.outputAmount} ${strategy.baseCurrency}`,
                  transaction: swapResult.signature
                });
                logger.info(` Swapped ${asset.amount} ${asset.symbol}  ${swapResult.outputAmount} ${strategy.baseCurrency}`);
              } catch (swapError) {
                logger.error(`Failed to swap ${asset.symbol} to ${strategy.baseCurrency}:`, swapError);
                swapResults.push({
                  from: `${asset.amount} ${asset.symbol}`,
                  error: swapError.message
                });
              }
            }
          }
          
          swapBackResult = {
            success: true,
            baseAssets,
            swapResults,
            message: `Swapped ${nonBaseAssets.length} assets back to ${strategy.baseCurrency}`
          };
        } else {
          // Meteora close failed, try to estimate what we should have
          logger.warn('Meteora position close failed, cannot retrieve assets for swapping');
          swapBackResult = {
            success: false,
            message: 'Cannot swap back - Meteora position close failed',
            error: meteoraCloseResult.error
          };
        }
      } catch (error) {
        logger.error('Error during swap back process:', error);
        swapBackResult = {
          success: false,
          message: 'Swap back process failed',
          error: error.message
        };
      }
      
      // Step 4: Remove from monitoring
      this.positionMonitor.removeStrategy(strategyId);
      
      // Step 5: Update strategy status
      strategy.status = 'closed';
      strategy.closedAt = new Date();
      strategy.closeReason = reason;
      strategy.closeTrigger = trigger;
      strategy.closeResults = {
        lighter: lighterCloseResults,
        meteora: meteoraCloseResult,
        swapBack: swapBackResult
      };
      
      logger.info(` Strategy ${strategyId} closed successfully`, {
        reason,
        lighterPositions: lighterCloseResults.length,
        meteoraClosed: !!meteoraCloseResult.success
      });
      
      return strategy;
      
    } catch (error) {
      logger.error(`Error closing strategy ${strategyId}:`, error);
      throw error;
    }
  }

  /**
   * Validate strategy parameters
   * @param {object} params 
   */
  validateStrategyParams(params) {
    const { poolAddress, baseAmount, lighterInstrument } = params;
    
    if (!poolAddress) {
      throw new Error('Pool address is required');
    }
    
    if (!baseAmount || baseAmount <= 0) {
      throw new Error('Base amount must be positive');
    }
    
    if (!lighterInstrument) {
      throw new Error('Lighter instrument is required');
    }
  }

  /**
   * Cleanup failed strategy
   * @param {string} strategyId 
   * @param {Error} error 
   */
  async cleanupFailedStrategy(strategyId, error) {
    try {
      logger.info(`Cleaning up failed strategy ${strategyId}`);
      
      const strategy = this.activeStrategies.get(strategyId);
      if (strategy) {
        this.positionMonitor.removeStrategy(strategyId);
        strategy.status = 'failed';
        strategy.error = error.message;
        strategy.failedAt = new Date();
      }
      
    } catch (cleanupError) {
      logger.error(`Error during cleanup of ${strategyId}:`, cleanupError);
    }
  }

  /**
   * Get status of all strategies
   * @returns {object}
   */
  getStatus() {
    const strategies = {};
    
    for (const [strategyId, strategy] of this.activeStrategies) {
      strategies[strategyId] = {
        status: strategy.status,
        poolAddress: strategy.poolAddress,
        baseAmount: strategy.baseAmount,
        lighterInstrument: strategy.lighterInstrument,
        createdAt: strategy.createdAt,
        meteoraPositionId: strategy.meteoraPosition?.positionId,
        lighterPositions: strategy.lighterPositions?.map(p => ({
          symbol: p.symbol,
          size: p.size,
          isSimulated: p.isSimulated
        }))
      };
    }
    
    return {
      isRunning: this.isRunning,
      activeStrategies: this.activeStrategies.size,
      monitoring: this.positionMonitor.getStatus(),
      strategies
    };
  }

  /**
   * Get detailed strategy information
   * @param {string} strategyId 
   * @returns {object|null}
   */
  getStrategy(strategyId) {
    return this.activeStrategies.get(strategyId) || null;
  }

  /**
   * List all active strategies
   * @returns {Array<string>}
   */
  listStrategies() {
    return Array.from(this.activeStrategies.keys());
  }
}

export default DeltaNeutralStrategyWorker;