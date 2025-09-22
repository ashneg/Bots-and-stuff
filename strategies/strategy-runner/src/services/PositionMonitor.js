import logger from '../utils/logger.js';
import LighterWebSocketClient from './LighterWebSocketClient.js';

/**
 * Position Monitor for tracking price movements and triggering position closures
 */
export class PositionMonitor {
  constructor(meteoraClient, lighterClient) {
    this.meteoraClient = meteoraClient;
    this.lighterClient = lighterClient;
    this.wsClient = new LighterWebSocketClient();
    
    this.activeStrategies = new Map(); // strategyId -> strategy info
    this.priceHistory = new Map(); // symbol -> price history
    this.outOfRangeTimers = new Map(); // strategyId -> timer info
    this.isMonitoring = false;
    
    this.OUT_OF_RANGE_THRESHOLD = 30 * 1000; // 30 seconds in milliseconds
    
    logger.info('Position Monitor initialized');
  }

  /**
   * Start monitoring positions
   * @returns {Promise<void>}
   */
  async startMonitoring() {
    try {
      if (this.isMonitoring) {
        logger.warn('Position monitoring already started');
        return;
      }

      logger.info('Starting position monitoring...');
      
      // Try to connect to Lighter WebSocket, but don't fail if it doesn't work
      try {
        await this.wsClient.connect();
        logger.info(' WebSocket connected successfully');
      } catch (wsError) {
        logger.warn('WebSocket connection failed, continuing without real-time monitoring:', wsError.message);
      }
      
      this.isMonitoring = true;
      logger.info(' Position monitoring started');
      
    } catch (error) {
      logger.error('Failed to start position monitoring:', error);
      throw error;
    }
  }

  /**
   * Stop monitoring positions
   */
  stopMonitoring() {
    logger.info('Stopping position monitoring...');
    
    this.isMonitoring = false;
    
    // Clear all timers
    for (const [strategyId, timerInfo] of this.outOfRangeTimers) {
      clearTimeout(timerInfo.timer);
    }
    this.outOfRangeTimers.clear();
    
    // Disconnect WebSocket
    this.wsClient.disconnect();
    
    logger.info('Position monitoring stopped');
  }

  /**
   * Add a strategy to monitor
   * @param {object} strategyInfo
   * @param {string} strategyInfo.strategyId - Unique strategy identifier
   * @param {string} strategyInfo.poolAddress - Meteora pool address
   * @param {object} strategyInfo.meteoraPosition - Meteora position info
   * @param {Array} strategyInfo.lighterPositions - Array of Lighter positions
   * @param {function} strategyInfo.onPositionOutOfRange - Callback when position goes out of range
   */
  addStrategy(strategyInfo) {
    const { strategyId, lighterPositions } = strategyInfo;
    
    logger.info(`Adding strategy to monitor: ${strategyId}`, {
      meteoraPosition: strategyInfo.meteoraPosition.positionId,
      lighterPositions: lighterPositions.map(p => `${p.symbol}:${p.size}`)
    });
    
    this.activeStrategies.set(strategyId, strategyInfo);
    
    // Subscribe to price feeds for all instruments being shorted
    lighterPositions.forEach(position => {
      this.subscribeToPriceFeed(strategyId, position.symbol);
    });
  }

  /**
   * Remove a strategy from monitoring
   * @param {string} strategyId 
   */
  removeStrategy(strategyId) {
    logger.info(`Removing strategy from monitor: ${strategyId}`);
    
    const strategyInfo = this.activeStrategies.get(strategyId);
    if (!strategyInfo) {
      logger.warn(`Strategy ${strategyId} not found in monitor`);
      return;
    }
    
    // Clear any pending timers
    const timerInfo = this.outOfRangeTimers.get(strategyId);
    if (timerInfo) {
      clearTimeout(timerInfo.timer);
      this.outOfRangeTimers.delete(strategyId);
    }
    
    // Unsubscribe from price feeds
    strategyInfo.lighterPositions.forEach(position => {
      this.unsubscribeFromPriceFeed(strategyId, position.symbol);
    });
    
    this.activeStrategies.delete(strategyId);
  }

  /**
   * Subscribe to price feed for a symbol
   * @param {string} strategyId 
   * @param {string} symbol 
   */
  subscribeToPriceFeed(strategyId, symbol) {
    logger.info(`Subscribing to price feed: ${symbol} for strategy ${strategyId}`);
    
    const callback = (symbol, priceData) => {
      this.handlePriceUpdate(strategyId, symbol, priceData);
    };
    
    this.wsClient.subscribeToPriceFeed(symbol, callback);
  }

  /**
   * Unsubscribe from price feed for a symbol
   * @param {string} strategyId 
   * @param {string} symbol 
   */
  unsubscribeFromPriceFeed(strategyId, symbol) {
    logger.info(`Unsubscribing from price feed: ${symbol} for strategy ${strategyId}`);
    
    // Note: This is simplified - in practice you'd need to track callbacks per strategy
    // For now, we'll just log the unsubscription
  }

  /**
   * Handle price updates from WebSocket
   * @param {string} strategyId 
   * @param {string} symbol 
   * @param {object} priceData 
   */
  async handlePriceUpdate(strategyId, symbol, priceData) {
    try {
      const strategyInfo = this.activeStrategies.get(strategyId);
      if (!strategyInfo) {
        return; // Strategy no longer being monitored
      }

      // Update price history
      const historyKey = `${strategyId}:${symbol}`;
      if (!this.priceHistory.has(historyKey)) {
        this.priceHistory.set(historyKey, []);
      }
      
      const history = this.priceHistory.get(historyKey);
      history.push({
        price: priceData.price,
        timestamp: priceData.timestamp
      });
      
      // Keep only last 100 price points
      if (history.length > 100) {
        history.shift();
      }

      // Check if Meteora position is out of range
      await this.checkPositionRange(strategyId, symbol, priceData);
      
    } catch (error) {
      logger.error(`Error handling price update for ${strategyId}:${symbol}:`, error);
    }
  }

  /**
   * Check if position is out of range and start/cancel timers accordingly
   * @param {string} strategyId 
   * @param {string} symbol 
   * @param {object} priceData 
   */
  async checkPositionRange(strategyId, symbol, priceData) {
    try {
      const strategyInfo = this.activeStrategies.get(strategyId);
      if (!strategyInfo) {
        return;
      }

      const { poolAddress, meteoraPosition } = strategyInfo;
      
      // Check if position is out of range
      const isOutOfRange = await this.meteoraClient.isPositionOutOfRange(
        poolAddress, 
        meteoraPosition.positionInfo
      );

      logger.debug(`Range check for ${strategyId}:`, {
        symbol,
        price: priceData.price,
        isOutOfRange,
        timestamp: new Date(priceData.timestamp).toISOString()
      });

      if (isOutOfRange) {
        await this.handlePositionOutOfRange(strategyId, symbol, priceData);
      } else {
        await this.handlePositionInRange(strategyId, symbol, priceData);
      }
      
    } catch (error) {
      logger.error(`Error checking position range for ${strategyId}:`, error);
    }
  }

  /**
   * Handle when position goes out of range
   * @param {string} strategyId 
   * @param {string} symbol 
   * @param {object} priceData 
   */
  async handlePositionOutOfRange(strategyId, symbol, priceData) {
    const timerInfo = this.outOfRangeTimers.get(strategyId);
    
    if (timerInfo) {
      // Timer already running - update the symbol that triggered it
      logger.debug(`Position ${strategyId} still out of range (${symbol} at ${priceData.price})`);
      timerInfo.triggerSymbol = symbol;
      timerInfo.triggerPrice = priceData.price;
      timerInfo.lastUpdate = Date.now();
      return;
    }

    // Start new timer
    logger.warn(`Position ${strategyId} went out of range! Starting 30s timer...`, {
      symbol,
      price: priceData.price,
      timestamp: new Date(priceData.timestamp).toISOString()
    });

    const timer = setTimeout(async () => {
      await this.triggerPositionClosure(strategyId, symbol, priceData);
    }, this.OUT_OF_RANGE_THRESHOLD);

    this.outOfRangeTimers.set(strategyId, {
      timer,
      startTime: Date.now(),
      triggerSymbol: symbol,
      triggerPrice: priceData.price,
      lastUpdate: Date.now()
    });
  }

  /**
   * Handle when position comes back in range
   * @param {string} strategyId 
   * @param {string} symbol 
   * @param {object} priceData 
   */
  async handlePositionInRange(strategyId, symbol, priceData) {
    const timerInfo = this.outOfRangeTimers.get(strategyId);
    
    if (timerInfo) {
      // Cancel the timer - position is back in range
      logger.info(`Position ${strategyId} back in range! Cancelling closure timer.`, {
        symbol,
        price: priceData.price,
        timerDuration: Date.now() - timerInfo.startTime
      });
      
      clearTimeout(timerInfo.timer);
      this.outOfRangeTimers.delete(strategyId);
    }
  }

  /**
   * Trigger position closure after being out of range for 30+ seconds
   * @param {string} strategyId 
   * @param {string} symbol 
   * @param {object} priceData 
   */
  async triggerPositionClosure(strategyId, symbol, priceData) {
    try {
      logger.warn(`Warning: Triggering position closure for ${strategyId}`, {
        reason: 'Out of range for 30+ seconds',
        triggerSymbol: symbol,
        triggerPrice: priceData.price
      });

      const strategyInfo = this.activeStrategies.get(strategyId);
      if (!strategyInfo) {
        logger.error(`Strategy ${strategyId} not found during closure trigger`);
        return;
      }

      // Remove timer
      this.outOfRangeTimers.delete(strategyId);

      // Call the strategy's closure callback
      if (strategyInfo.onPositionOutOfRange) {
        await strategyInfo.onPositionOutOfRange(strategyId, {
          triggerSymbol: symbol,
          triggerPrice: priceData.price,
          timestamp: Date.now()
        });
      } else {
        logger.error(`No closure callback defined for strategy ${strategyId}`);
      }

    } catch (error) {
      logger.error(`Error triggering position closure for ${strategyId}:`, error);
    }
  }

  /**
   * Get monitoring status
   * @returns {object}
   */
  getStatus() {
    return {
      isMonitoring: this.isMonitoring,
      activeStrategies: this.activeStrategies.size,
      wsConnected: this.wsClient.isConnectedToWebSocket(),
      outOfRangeTimers: this.outOfRangeTimers.size,
      strategies: Array.from(this.activeStrategies.keys())
    };
  }

  /**
   * Get latest prices for all monitored symbols
   * @returns {object}
   */
  getLatestPrices() {
    const prices = {};
    
    for (const [strategyId, strategyInfo] of this.activeStrategies) {
      strategyInfo.lighterPositions.forEach(position => {
        const priceData = this.wsClient.getLatestPrice(position.symbol);
        if (priceData) {
          prices[position.symbol] = priceData;
        }
      });
    }
    
    return prices;
  }
}

export default PositionMonitor;