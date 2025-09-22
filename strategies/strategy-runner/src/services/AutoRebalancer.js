import logger from '../utils/logger.js';

/**
 * AutoRebalancer - Handles automatic position rebalancing when price goes out of range
 */
export default class AutoRebalancer {
  constructor(config = {}) {
    this.connection = config.connection;
    this.jupiterClient = config.jupiterClient;
    this.meteoraClient = config.meteoraClient;
    this.exchangeService = config.exchangeService;
    this.rebalanceInProgress = new Set();
  }

  /**
   * Handle out-of-range event and rebalance the position
   * @param {Object} event - Price out of range event
   * @param {Object} positionData - Current position data
   * @returns {Promise<Object>} New position data
   */
  async handleOutOfRange(event, positionData) {
    const { strategyId, currentPrice, direction } = event;

    // Prevent concurrent rebalancing for the same strategy
    if (this.rebalanceInProgress.has(strategyId)) {
      logger.warn(`Rebalance already in progress for strategy ${strategyId}`);
      return null;
    }

    this.rebalanceInProgress.add(strategyId);

    try {
      logger.info(`Starting auto-rebalance for strategy ${strategyId}`, {
        currentPrice,
        direction,
        oldRange: { lower: event.lowerPrice, upper: event.upperPrice }
      });

      // Step 1: Close existing positions
      const closeResults = await this.closePositions(positionData);
      
      // Step 2: Calculate new range based on current price
      const newRange = this.calculateNewRange(currentPrice, positionData);
      
      // Step 3: Create new positions with updated range
      const newPosition = await this.createNewPosition({
        ...positionData,
        ...newRange,
        closedAmount: closeResults.totalReceived
      });

      logger.info(`Auto-rebalance completed for strategy ${strategyId}`, {
        oldRange: { lower: event.lowerPrice, upper: event.upperPrice },
        newRange,
        newPositionId: newPosition.positionId
      });

      return newPosition;

    } catch (error) {
      logger.error(`Auto-rebalance failed for strategy ${strategyId}`, error);
      throw error;
    } finally {
      this.rebalanceInProgress.delete(strategyId);
    }
  }

  /**
   * Close both Meteora and Lighter positions
   * @param {Object} positionData
   * @returns {Promise<Object>} Closing results
   */
  async closePositions(positionData) {
    const results = {
      meteora: null,
      lighter: null,
      totalReceived: 0
    };

    // Close Lighter position first
    if (positionData.lighterPositionId) {
      try {
        logger.info('Closing Lighter position for rebalance', {
          positionId: positionData.lighterPositionId
        });
        
        results.lighter = await this.exchangeService.closeLighterPosition(
          positionData.lighterPositionId,
          positionData.lighterInstrument,
          positionData.originalAmount / 2 // Assuming half was shorted
        );
        
        logger.info('Lighter position closed', results.lighter);
      } catch (error) {
        logger.error('Failed to close Lighter position during rebalance:', error);
      }
    }

    // Close Meteora position
    try {
      logger.info('Closing Meteora position for rebalance', {
        positionId: positionData.positionId
      });

      const removeResult = await this.meteoraClient.removePosition(
        positionData.poolAddress,
        positionData.positionId
      );

      results.meteora = removeResult;
      
      // Get token balances and swap back to original asset
      const swapResults = await this.swapToOriginalAsset(positionData);
      results.totalReceived = swapResults.totalReceived;
      
      logger.info('Meteora position closed', {
        txHash: removeResult.txHash,
        totalReceived: results.totalReceived
      });

    } catch (error) {
      logger.error('Failed to close Meteora position during rebalance:', error);
      throw error;
    }

    return results;
  }

  /**
   * Swap tokens back to original asset
   * @param {Object} positionData
   * @returns {Promise<Object>} Swap results
   */
  async swapToOriginalAsset(positionData) {
    // Real swap implementation required - no simulation allowed
    throw new Error('Real swap implementation required. Implement Jupiter swap integration for production use.');
  }

  /**
   * Calculate new range based on current price
   * @param {number} currentPrice
   * @param {Object} positionData
   * @returns {Object} New price range
   */
  calculateNewRange(currentPrice, positionData) {
    // Default range percentage (can be customized)
    const rangePercent = 10; // ±10%
    
    const lowerPrice = currentPrice * (1 - rangePercent / 100);
    const upperPrice = currentPrice * (1 + rangePercent / 100);

    // Round to reasonable precision
    const precision = currentPrice < 1 ? 4 : currentPrice < 100 ? 2 : 0;
    
    return {
      currentPrice: parseFloat(currentPrice.toFixed(precision)),
      lowerPrice: parseFloat(lowerPrice.toFixed(precision)),
      upperPrice: parseFloat(upperPrice.toFixed(precision)),
      rangePercent
    };
  }

  /**
   * Create new position with updated range
   * @param {Object} params
   * @returns {Promise<Object>} New position data
   */
  async createNewPosition(params) {
    const {
      poolAddress,
      originalAsset,
      closedAmount,
      currentPrice,
      lowerPrice,
      upperPrice,
      lighterInstrument
    } = params;

    try {
      logger.info('Creating new position with updated range', {
        poolAddress,
        amount: closedAmount,
        range: { lowerPrice, upperPrice, currentPrice }
      });

      // Step 1: Get pool info
      const poolInfo = await this.getPoolInfo(poolAddress);
      
      // Step 2: Calculate token distribution for new range
      const distribution = this.calculateTokenDistribution(
        closedAmount,
        originalAsset,
        currentPrice,
        poolInfo
      );

      // Step 3: Perform swaps if needed
      const swapResults = await this.performSwaps(distribution, originalAsset);
      
      // Step 4: Create Meteora position
      const meteoraPosition = await this.meteoraClient.createPosition(
        poolAddress,
        swapResults.baseAmount,
        swapResults.quoteAmount,
        lowerPrice,
        upperPrice
      );

      // Step 5: Create Lighter short position
      let lighterPosition = null;
      if (lighterInstrument) {
        try {
          lighterPosition = await this.exchangeService.openLighterShort({
            pair: lighterInstrument,
            amount: swapResults.baseAmount / 1e9 // Convert from lamports
          });
        } catch (error) {
          logger.error('Failed to open Lighter position during rebalance:', error);
        }
      }

      return {
        positionId: meteoraPosition.positionPubKey.toString(),
        poolAddress,
        meteoraPosition,
        lighterPosition,
        swapResults,
        range: { lowerPrice, upperPrice, currentPrice }
      };

    } catch (error) {
      logger.error('Failed to create new position during rebalance:', error);
      throw error;
    }
  }

  /**
   * Get pool information
   * @param {string} poolAddress
   * @returns {Promise<Object>} Pool info
   */
  async getPoolInfo(poolAddress) {
    // Fetch pool information from Meteora API - no hardcoded values
    throw new Error('Pool information must be provided - no hardcoded fallbacks available');
  }

  /**
   * Calculate token distribution for liquidity provision
   * @param {number} amount
   * @param {string} asset
   * @param {number} currentPrice
   * @param {Object} poolInfo
   * @returns {Object} Token distribution
   */
  calculateTokenDistribution(amount, asset, currentPrice, poolInfo) {
    // Simplified 50/50 distribution
    // In production, this would be more sophisticated based on the range
    return {
      baseAmount: amount * 0.5,
      quoteAmount: amount * 0.5 * currentPrice,
      needsSwap: true
    };
  }

  /**
   * Perform necessary swaps for liquidity provision
   * @param {Object} distribution
   * @param {string} originalAsset
   * @returns {Promise<Object>} Swap results
   */
  async performSwaps(distribution, originalAsset) {
    // Simplified implementation
    // In production, use Jupiter to perform actual swaps
    return {
      baseAmount: Math.floor(distribution.baseAmount * 1e9), // Convert to lamports
      quoteAmount: Math.floor(distribution.quoteAmount * 1e6), // USDC has 6 decimals
      swaps: []
    };
  }
}