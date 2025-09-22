import RangeCalculator from '../services/RangeCalculator.js';
import RebalanceManager from '../services/RebalanceManager.js';
import PriceDataService from '../services/PriceDataService.js';
import rangeConfig from '../../config/rangeConfig.js';
import _ from 'lodash';

class DeltaNeutralStrategy {
  constructor(config = {}) {
    this.config = {
      ...rangeConfig,
      ...config,
      pair: config.pair || 'SOL/USDT',
      timeframe: config.timeframe || '4h',
      positionSize: config.positionSize || 1000,
      rebalanceCheckInterval: config.rebalanceCheckInterval || rangeConfig.rebalancing.checkInterval
    };
    
    // Initialize services
    this.rangeCalculator = new RangeCalculator(this.config.rangeCalculator);
    this.rebalanceManager = new RebalanceManager(this.rangeCalculator, this.config.rebalancing);
    this.priceDataService = new PriceDataService(config.exchange);
    
    // Strategy state
    this.pair = this.config.pair;
    this.position = null;
    this.priceData = [];
    this.currentPrice = null;
    this.lastRebalanceReason = null;
    this.isRunning = false;
    this.monitoringInterval = null;
    
    // Mock exchange for now - replace with real exchange integration
    this.exchange = config.exchange || this.createMockExchange();
  }

  /**
   * Initialize and open the delta-neutral position
   */
  async initializePosition() {
    try {
      console.log(`[DeltaNeutralStrategy] Initializing position for ${this.pair}`);
      
      // Fetch price data
      await this.updatePriceData();
      
      // Calculate optimal range using BB and ATR
      const rangeValues = await this.rangeCalculator.calculateOptimalRange(
        this.pair,
        this.config.timeframe,
        this.priceData
      );
      
      console.log(`[DeltaNeutralStrategy] Calculated range:`, rangeValues);
      
      // Open positions
      await this.openPositions(rangeValues);
      
      // Start monitoring
      this.startMonitoring();
      
      return {
        success: true,
        position: this.position,
        range: rangeValues
      };
    } catch (error) {
      console.error('[DeltaNeutralStrategy] Failed to initialize position:', error);
      throw error;
    }
  }

  /**
   * Update price data from exchange
   */
  async updatePriceData() {
    try {
      this.priceData = await this.priceDataService.fetchOHLCV(
        this.pair,
        this.config.timeframe,
        100
      );
      
      if (this.priceData && this.priceData.length > 0) {
        this.currentPrice = this.priceData[this.priceData.length - 1].close;
      }
    } catch (error) {
      console.error('[DeltaNeutralStrategy] Failed to update price data:', error);
      throw error;
    }
  }

  /**
   * Open delta-neutral positions on both spot and perp markets
   */
  async openPositions(rangeValues) {
    const positionSize = this.config.positionSize;
    
    // Mock position opening - replace with actual exchange calls
    this.position = {
      spot: {
        size: positionSize,
        entry: this.currentPrice,
        side: 'long',
        exchange: 'meteora'
      },
      perp: {
        size: -positionSize,
        entry: this.currentPrice,
        side: 'short',
        exchange: 'lighter'
      },
      range: rangeValues,
      openTime: Date.now(),
      lastRebalanceTime: Date.now(),
      lastBBPosition: rangeValues.metadata.currentBBPosition,
      unrealizedPnL: 0,
      estimatedGasCost: 0.1
    };
    
    console.log(`[DeltaNeutralStrategy] Opened positions:`, this.position);
  }

  /**
   * Start monitoring loop for rebalancing
   */
  startMonitoring() {
    if (this.monitoringInterval) {
      clearInterval(this.monitoringInterval);
    }
    
    this.isRunning = true;
    
    // Initial check
    this.monitor();
    
    // Set up periodic monitoring
    this.monitoringInterval = setInterval(
      () => this.monitor(),
      this.config.rebalanceCheckInterval
    );
    
    console.log(`[DeltaNeutralStrategy] Started monitoring with ${this.config.rebalanceCheckInterval}ms interval`);
  }

  /**
   * Main monitoring function that checks for rebalance conditions
   */
  async monitor() {
    if (!this.isRunning || !this.position) {
      return;
    }
    
    try {
      // Update current price
      await this.updatePriceData();
      
      // Update position P&L
      this.updatePositionPnL();
      
      // Get current BB values for optimal crossing check
      const prices = this.priceData.map(c => c.close);
      const bbValues = this.rangeCalculator.calculateBollingerBands(
        prices,
        this.config.rangeCalculator.bollinger.period,
        this.config.rangeCalculator.bollinger.stdDev
      );
      
      // Check if rebalancing is needed
      const { shouldRebalance, reason } = this.rebalanceManager.shouldRebalance(
        this.currentPrice,
        this.position,
        bbValues
      );
      
      if (shouldRebalance) {
        console.log(`[DeltaNeutralStrategy] Rebalancing triggered: ${reason}`);
        this.lastRebalanceReason = reason;
        await this.rebalanceManager.executeRebalance(this);
      } else {
        console.log(`[DeltaNeutralStrategy] Position within range. Current price: ${this.currentPrice}, Range: ${this.position.range.lowerBound}-${this.position.range.upperBound}`);
      }
    } catch (error) {
      console.error('[DeltaNeutralStrategy] Monitor error:', error);
    }
  }

  /**
   * Update position P&L based on current price
   */
  updatePositionPnL() {
    if (!this.position || !this.currentPrice) {
      return;
    }
    
    const spotPnL = (this.currentPrice - this.position.spot.entry) * this.position.spot.size;
    const perpPnL = (this.position.perp.entry - this.currentPrice) * Math.abs(this.position.perp.size);
    
    this.position.unrealizedPnL = spotPnL + perpPnL;
    
    // Update estimated gas cost (mock)
    this.position.estimatedGasCost = 0.1 + Math.random() * 0.05;
  }

  /**
   * Stop the strategy and close all positions
   */
  async stop() {
    console.log('[DeltaNeutralStrategy] Stopping strategy...');
    
    this.isRunning = false;
    
    if (this.monitoringInterval) {
      clearInterval(this.monitoringInterval);
      this.monitoringInterval = null;
    }
    
    // Close all positions
    if (this.position) {
      await this.closeAllPositions();
    }
  }

  /**
   * Close all open positions
   */
  async closeAllPositions() {
    console.log('[DeltaNeutralStrategy] Closing all positions...');
    
    // Mock closing - replace with actual exchange calls
    this.position = null;
  }

  /**
   * Get strategy status and metrics
   */
  getStatus() {
    const rebalanceStats = this.rebalanceManager.getRebalanceStats();
    
    return {
      isRunning: this.isRunning,
      pair: this.pair,
      currentPrice: this.currentPrice,
      position: this.position,
      rebalanceStats,
      lastRebalanceReason: this.lastRebalanceReason,
      config: {
        timeframe: this.config.timeframe,
        positionSize: this.config.positionSize,
        rebalanceCheckInterval: this.config.rebalanceCheckInterval
      }
    };
  }

  /**
   * Create mock exchange for testing - replace with real exchange
   */
  createMockExchange() {
    return {
      name: 'mock',
      createOrder: async (symbol, type, side, amount, price) => {
        console.log(`[MockExchange] Order: ${symbol} ${type} ${side} ${amount} @ ${price}`);
        return { id: 'mock_' + Date.now(), status: 'filled' };
      },
      cancelAllOrders: async (symbol) => {
        console.log(`[MockExchange] Cancelled all orders for ${symbol}`);
        return true;
      },
      closePosition: async (position) => {
        console.log(`[MockExchange] Closed position:`, position);
        return true;
      }
    };
  }
}

export default DeltaNeutralStrategy;