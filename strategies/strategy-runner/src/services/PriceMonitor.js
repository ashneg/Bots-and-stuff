import logger from '../utils/logger.js';

/**
 * PriceMonitor - Monitors price changes and detects when positions go out of range
 * Uses Lighter Exchange WebSocket for real-time price data
 */
export default class PriceMonitor {
  constructor(config = {}) {
    this.lighterClient = config.lighterClient; // LighterClient instance for WebSocket prices
    this.activeMonitors = new Map(); // strategyId -> monitor config
    this.checkInterval = config.checkInterval || 30000; // 30 seconds default
    this.intervalHandle = null;
    
    if (!this.lighterClient) {
      logger.warn('PriceMonitor initialized without LighterClient - price monitoring may not work');
    }
  }

  /**
   * Start monitoring a strategy
   * @param {Object} params
   * @param {string} params.strategyId - Unique strategy identifier
   * @param {string} params.instrument - Lighter instrument to monitor (e.g., 'SOL-PERP')
   * @param {number} params.lowerPrice - Lower price bound
   * @param {number} params.upperPrice - Upper price bound
   * @param {Function} params.onOutOfRange - Callback when price goes out of range
   */
  startMonitoring({ strategyId, instrument, lowerPrice, upperPrice, onOutOfRange }) {
    logger.info(`Starting price monitoring for strategy ${strategyId}`, {
      instrument,
      range: { lowerPrice, upperPrice }
    });

    this.activeMonitors.set(strategyId, {
      instrument,
      lowerPrice,
      upperPrice,
      onOutOfRange,
      lastCheck: new Date(),
      inRange: true
    });

    // Start the monitoring loop if not already running
    if (!this.intervalHandle) {
      this.startMonitoringLoop();
    }
  }

  /**
   * Stop monitoring a strategy
   * @param {string} strategyId
   */
  stopMonitoring(strategyId) {
    logger.info(`Stopping price monitoring for strategy ${strategyId}`);
    this.activeMonitors.delete(strategyId);

    // Stop the monitoring loop if no active monitors
    if (this.activeMonitors.size === 0 && this.intervalHandle) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
    }
  }

  /**
   * Start the monitoring loop
   */
  startMonitoringLoop() {
    this.intervalHandle = setInterval(async () => {
      await this.checkAllPrices();
    }, this.checkInterval);

    // Run first check immediately
    this.checkAllPrices();
  }

  /**
   * Check prices for all active monitors
   */
  async checkAllPrices() {
    const monitors = Array.from(this.activeMonitors.entries());
    
    for (const [strategyId, monitor] of monitors) {
      try {
        const currentPrice = await this.getCurrentPrice(monitor.instrument);
        
        // Check if price is within range
        const wasInRange = monitor.inRange;
        const isInRange = currentPrice >= monitor.lowerPrice && currentPrice <= monitor.upperPrice;
        
        monitor.inRange = isInRange;
        monitor.lastCheck = new Date();
        monitor.lastPrice = currentPrice;

        // Trigger callback if price went out of range
        if (wasInRange && !isInRange) {
          logger.warn(`Price out of range for strategy ${strategyId}`, {
            instrument: monitor.instrument,
            currentPrice,
            range: { lower: monitor.lowerPrice, upper: monitor.upperPrice }
          });

          if (monitor.onOutOfRange) {
            monitor.onOutOfRange({
              strategyId,
              instrument: monitor.instrument,
              currentPrice,
              lowerPrice: monitor.lowerPrice,
              upperPrice: monitor.upperPrice,
              direction: currentPrice < monitor.lowerPrice ? 'below' : 'above'
            });
          }
        }

        logger.debug(`Price check for strategy ${strategyId}`, {
          instrument: monitor.instrument,
          currentPrice,
          inRange: isInRange
        });

      } catch (error) {
        logger.error(`Failed to check price for strategy ${strategyId}`, error);
      }
    }
  }

  /**
   * Get current price from Lighter Exchange
   * @param {string} instrument - e.g., 'SOL-PERP'
   * @returns {Promise<number>} Current price
   */
  async getCurrentPrice(instrument) {
    try {
      if (!this.lighterClient) {
        throw new Error('LighterClient not available for price fetching');
      }
      
      // Extract symbol from instrument (e.g., 'SOL-PERP' -> 'SOL')
      const symbol = instrument.replace('-PERP', '');
      
      // Get price from WebSocket feed
      const price = await this.lighterClient.getPrice(symbol);
      
      logger.debug(`Current price for ${instrument} (${symbol}): $${price}`);
      return price;
      
    } catch (error) {
      logger.error(`Failed to get real price for ${instrument}`, error);
      throw new Error(`Failed to fetch real price for ${instrument}: ${error.message}. Check WebSocket connectivity.`);
    }
  }

  /**
   * Get price history from Lighter Exchange
   * @param {string} instrument
   * @param {number} hours - Number of hours of history
   * @returns {Promise<Array>} Price history
   */
  async getPriceHistory(instrument, hours = 24) {
    try {
      // Real price history from Lighter API
      const response = await fetch(`${this.lighterApiUrl}/markets/${instrument}/candles?interval=1h&limit=${hours}`);
      if (!response.ok) {
        throw new Error(`Failed to fetch price history: ${response.statusText}`);
      }
      const data = await response.json();
      return data.map(candle => ({
        timestamp: candle.timestamp,
        price: parseFloat(candle.close)
      }));
    } catch (error) {
      logger.error(`Failed to get real price history for ${instrument}`, error);
      throw new Error(`Failed to fetch real price history for ${instrument}: ${error.message}. Check Lighter API connectivity.`);
    }
  }

  /**
   * Simulated method removed - using real data only
   * @deprecated Use real price history instead
   */
  async getSimulatedPriceHistory(instrument, hours = 24) {
    throw new Error('Simulation not supported. Use real price data only.');
  }

  /**
   * Continue with rest of original method logic
   */
  async _originalGetPriceHistoryLogic(instrument, hours = 24) {
    try {
      const history = [];
      const now = Date.now();
      const interval = (hours * 60 * 60 * 1000) / 100; // 100 data points

      for (let i = 0; i < 100; i++) {
        const timestamp = now - (interval * i);
        const variation = (Math.random() - 0.5) * 0.05;
        const price = currentPrice * (1 + variation);
        
        history.unshift({
          timestamp: new Date(timestamp).toISOString(),
          price: price
        });
      }

      return history;

      // Production implementation would fetch from Lighter API
    } catch (error) {
      logger.error(`Failed to get price history for ${instrument}`, error);
      throw error;
    }
  }

  /**
   * Get monitoring status for all strategies
   * @returns {Object} Status of all monitors
   */
  getMonitoringStatus() {
    const status = {};
    
    for (const [strategyId, monitor] of this.activeMonitors) {
      status[strategyId] = {
        instrument: monitor.instrument,
        lowerPrice: monitor.lowerPrice,
        upperPrice: monitor.upperPrice,
        lastCheck: monitor.lastCheck,
        lastPrice: monitor.lastPrice,
        inRange: monitor.inRange
      };
    }

    return status;
  }

  /**
   * Clean up resources
   */
  cleanup() {
    if (this.intervalHandle) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
    }
    this.activeMonitors.clear();
  }
}