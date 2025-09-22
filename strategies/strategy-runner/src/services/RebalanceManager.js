import _ from 'lodash';

class RebalanceManager {
  constructor(rangeCalculator, config = {}) {
    this.rangeCalculator = rangeCalculator;
    this.rebalanceHistory = [];
    this.config = {
      checkInterval: config.checkInterval || 3600000, // 1 hour
      forceRebalanceHours: config.forceRebalanceHours || 48,
      profitThreshold: config.profitThreshold || 3.0,
      criticalThreshold: 0.95,
      optimalThreshold: 0.7
    };
  }

  shouldRebalance(currentPrice, position, bbValues = null) {
    try {
      const checks = [
        this.checkCriticalRange(currentPrice, position),
        this.checkOptimalCrossing(currentPrice, position, bbValues),
        this.checkScheduledRebalance(position),
        this.checkProfitableRebalance(position)
      ];

      const triggeredCheck = checks.find(check => check.shouldRebalance);
      
      if (triggeredCheck) {
        this.logRebalanceDecision(triggeredCheck.reason, currentPrice, position);
        return triggeredCheck;
      }

      return { shouldRebalance: false, reason: null };
    } catch (error) {
      console.error('Error checking rebalance conditions:', error);
      return { shouldRebalance: false, reason: 'error' };
    }
  }

  checkCriticalRange(currentPrice, position) {
    if (!position || !position.range) {
      return { shouldRebalance: false, reason: null };
    }

    const { upperBound, lowerBound } = position.range;
    const rangeSize = upperBound - lowerBound;
    const upperCritical = upperBound - (rangeSize * (1 - this.config.criticalThreshold));
    const lowerCritical = lowerBound + (rangeSize * (1 - this.config.criticalThreshold));

    if (currentPrice >= upperCritical || currentPrice <= lowerCritical) {
      return {
        shouldRebalance: true,
        reason: `Critical: Price ${currentPrice} outside 95% of range [${lowerBound}-${upperBound}]`
      };
    }

    return { shouldRebalance: false, reason: null };
  }

  checkOptimalCrossing(currentPrice, position, bbValues) {
    if (!bbValues || !position || !position.lastBBPosition) {
      return { shouldRebalance: false, reason: null };
    }

    const currentBBPosition = this.getBBPosition(currentPrice, bbValues);
    const lastBBPosition = position.lastBBPosition;

    const crossedBands = (
      (lastBBPosition === 'below_middle' && currentBBPosition === 'above_middle') ||
      (lastBBPosition === 'above_middle' && currentBBPosition === 'below_middle') ||
      (lastBBPosition !== 'above_upper' && currentBBPosition === 'above_upper') ||
      (lastBBPosition !== 'below_lower' && currentBBPosition === 'below_lower')
    );

    if (crossedBands) {
      return {
        shouldRebalance: true,
        reason: `Optimal: Price crossed Bollinger Band from ${lastBBPosition} to ${currentBBPosition}`
      };
    }

    return { shouldRebalance: false, reason: null };
  }

  checkScheduledRebalance(position) {
    if (!position || !position.lastRebalanceTime) {
      return { shouldRebalance: false, reason: null };
    }

    const hoursSinceLastRebalance = (Date.now() - position.lastRebalanceTime) / (1000 * 60 * 60);

    if (hoursSinceLastRebalance >= this.config.forceRebalanceHours) {
      return {
        shouldRebalance: true,
        reason: `Scheduled: ${hoursSinceLastRebalance.toFixed(1)} hours since last rebalance`
      };
    }

    return { shouldRebalance: false, reason: null };
  }

  checkProfitableRebalance(position) {
    if (!position || !position.unrealizedPnL || !position.estimatedGasCost) {
      return { shouldRebalance: false, reason: null };
    }

    const profitRatio = position.unrealizedPnL / position.estimatedGasCost;

    if (profitRatio >= this.config.profitThreshold) {
      return {
        shouldRebalance: true,
        reason: `Profitable: Unrealized PnL (${position.unrealizedPnL.toFixed(2)}) > ${this.config.profitThreshold}x gas cost`
      };
    }

    return { shouldRebalance: false, reason: null };
  }

  async executeRebalance(strategy) {
    try {
      console.log('Starting rebalance execution...');
      
      const startTime = Date.now();
      const initialPosition = _.cloneDeep(strategy.position);

      // Step 1: Close current positions
      console.log('Closing current positions...');
      await this.closePositions(strategy);

      // Step 2: Calculate new range
      console.log('Calculating new optimal range...');
      const newRange = await strategy.rangeCalculator.calculateOptimalRange(
        strategy.pair,
        strategy.config.timeframe,
        strategy.priceData
      );

      // Step 3: Open new positions
      console.log('Opening new positions with range:', newRange);
      await this.openNewPositions(strategy, newRange);

      // Step 4: Log the rebalance
      const rebalanceRecord = {
        timestamp: Date.now(),
        executionTime: Date.now() - startTime,
        pair: strategy.pair,
        oldRange: initialPosition.range,
        newRange: newRange,
        reason: strategy.lastRebalanceReason,
        gasUsed: await this.estimateGasUsed(strategy),
        success: true
      };

      this.rebalanceHistory.push(rebalanceRecord);
      strategy.position.lastRebalanceTime = Date.now();
      strategy.position.lastBBPosition = this.getBBPosition(strategy.currentPrice, newRange.metadata.bbValues);

      console.log('Rebalance completed successfully:', rebalanceRecord);
      return rebalanceRecord;

    } catch (error) {
      console.error('Rebalance execution failed:', error);
      
      const failureRecord = {
        timestamp: Date.now(),
        pair: strategy.pair,
        reason: strategy.lastRebalanceReason,
        error: error.message,
        success: false
      };

      this.rebalanceHistory.push(failureRecord);
      throw error;
    }
  }

  async closePositions(strategy) {
    // Mock implementation - replace with actual exchange API calls
    console.log('Closing spot position:', strategy.position.spot);
    console.log('Closing perp position:', strategy.position.perp);
    
    // In real implementation:
    // await strategy.exchange.cancelAllOrders(strategy.pair);
    // await strategy.exchange.closePosition(strategy.spotPosition);
    // await strategy.exchange.closePosition(strategy.perpPosition);
    
    return true;
  }

  async openNewPositions(strategy, newRange) {
    // Mock implementation - replace with actual exchange API calls
    const positionSize = strategy.config.positionSize || 1000;
    
    const newPosition = {
      spot: {
        size: positionSize,
        entry: strategy.currentPrice,
        side: 'long'
      },
      perp: {
        size: -positionSize,
        entry: strategy.currentPrice,
        side: 'short'
      },
      range: newRange,
      openTime: Date.now()
    };

    console.log('Opening new positions:', newPosition);
    
    // In real implementation:
    // await strategy.exchange.createOrder(spotOrder);
    // await strategy.exchange.createOrder(perpOrder);
    
    strategy.position = { ...strategy.position, ...newPosition };
    return newPosition;
  }

  async estimateGasUsed(strategy) {
    // Mock implementation - replace with actual gas estimation
    const baseGas = 100000;
    const pricePerGas = 0.00001;
    const tokenPrice = strategy.currentPrice;
    
    return baseGas * pricePerGas * tokenPrice;
  }

  getBBPosition(currentPrice, bbValues) {
    if (!bbValues) return 'unknown';
    
    if (currentPrice > bbValues.upper) {
      return 'above_upper';
    } else if (currentPrice > bbValues.middle) {
      return 'above_middle';
    } else if (currentPrice > bbValues.lower) {
      return 'below_middle';
    }
    return 'below_lower';
  }

  logRebalanceDecision(reason, currentPrice, position) {
    console.log(`[RebalanceManager] Decision: ${reason}`);
    console.log(`Current Price: ${currentPrice}`);
    console.log(`Position Range: ${position?.range?.lowerBound} - ${position?.range?.upperBound}`);
  }

  getRebalanceHistory(limit = 10) {
    return this.rebalanceHistory.slice(-limit);
  }

  getRebalanceStats() {
    const successful = this.rebalanceHistory.filter(r => r.success).length;
    const failed = this.rebalanceHistory.filter(r => !r.success).length;
    const avgExecutionTime = _.mean(
      this.rebalanceHistory
        .filter(r => r.success && r.executionTime)
        .map(r => r.executionTime)
    );

    return {
      totalRebalances: this.rebalanceHistory.length,
      successful,
      failed,
      successRate: successful / (successful + failed) || 0,
      avgExecutionTime: avgExecutionTime || 0
    };
  }
}

export default RebalanceManager;