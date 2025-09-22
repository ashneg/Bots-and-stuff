import pkg from 'technicalindicators';
const { BollingerBands, ATR } = pkg;
import lodash from 'lodash';
const { mean: _mean } = lodash;

class RangeCalculator {
  constructor(config = {}) {
    this.config = {
      bollinger: {
        period: config.bollinger?.period || 21,
        stdDev: config.bollinger?.stdDev || 2
      },
      atr: {
        period: config.atr?.period || 14
      },
      timeframes: {
        primary: config.timeframes?.primary || '4h',
        secondary: config.timeframes?.secondary || '1d'
      },
      limits: {
        minRangePercent: config.limits?.minRangePercent || 1.0,
        maxRangePercent: config.limits?.maxRangePercent || 10.0
      }
    };
  }

  async calculateOptimalRange(pair, timeframe, priceData) {
    try {
      const requiredDataPoints = Math.max(this.config.bollinger.period, this.config.atr.period);
      
      if (!priceData || priceData.length < requiredDataPoints) {
        console.error(`Insufficient data for ${pair}: got ${priceData?.length || 0} candles, need ${requiredDataPoints}`);
        throw new Error(`Insufficient price data for calculations. Got ${priceData?.length || 0} candles, need at least ${requiredDataPoints}`);
      }

      const prices = priceData.map(candle => candle.close);
      const currentPrice = prices[prices.length - 1];

      const bbValues = this.calculateBollingerBands(prices, this.config.bollinger.period, this.config.bollinger.stdDev);
      const atrPercent = this.calculateATR(priceData, this.config.atr.period);
      const marketBias = this.determineMarketBias(currentPrice, bbValues);
      const volatilityRegime = this.determineVolatilityRegime(bbValues, currentPrice);

      let baseRange = this.calculateBaseRange(bbValues, atrPercent);
      baseRange = this.applyVolatilityAdjustments(baseRange, bbValues.width, atrPercent);
      
      const { upperBound, lowerBound } = this.applyMarketBias(currentPrice, baseRange, marketBias);

      const rangePercent = ((upperBound - lowerBound) / currentPrice) * 100;
      
      const clampedRange = this.enforceRangeLimits(rangePercent);
      
      const finalUpperBound = currentPrice * (1 + clampedRange / 200);
      const finalLowerBound = currentPrice * (1 - clampedRange / 200);

      // Determine decimal precision based on price magnitude
      const getPrecision = (price) => {
        if (price < 0.01) return 6;      // For very small prices like PUMP
        if (price < 0.1) return 5;
        if (price < 1) return 4;
        if (price < 10) return 3;
        return 2;
      };
      
      const precision = getPrecision(currentPrice);

      return {
        upperBound: parseFloat(finalUpperBound.toFixed(precision)),
        lowerBound: parseFloat(finalLowerBound.toFixed(precision)),
        centerPrice: parseFloat(currentPrice.toFixed(precision)),
        rangePercent: parseFloat(clampedRange.toFixed(2)),
        marketBias,
        volatilityRegime,
        confidence: this.calculateConfidence(priceData.length, bbValues.width),
        nextCheck: new Date(Date.now() + 3600000), // 1 hour from now
        metadata: {
          bbWidth: parseFloat(bbValues.width.toFixed(4)),
          atrPercent: parseFloat(atrPercent.toFixed(4)),
          currentBBPosition: this.getBBPosition(currentPrice, bbValues),
          pricePosition: this.determineMarketBias(currentPrice, bbValues) === 'bullish' ? 0.7 : 
                         this.determineMarketBias(currentPrice, bbValues) === 'bearish' ? 0.3 : 0.5
        }
      };
    } catch (error) {
      console.error('Error calculating optimal range:', error);
      throw error;
    }
  }

  calculateBollingerBands(prices, period = 21, stdDev = 2) {
    const bb = new BollingerBands({
      period,
      values: prices,
      stdDev
    });
    const bbResult = bb.result;

    if (!bbResult || bbResult.length === 0) {
      throw new Error('Failed to calculate Bollinger Bands');
    }

    const lastBB = bbResult[bbResult.length - 1];
    const width = (lastBB.upper - lastBB.lower) / lastBB.middle;

    return {
      upper: lastBB.upper,
      middle: lastBB.middle,
      lower: lastBB.lower,
      width
    };
  }

  calculateATR(candles, period = 14) {
    const atrInput = {
      high: candles.map(c => c.high),
      low: candles.map(c => c.low),
      close: candles.map(c => c.close),
      period
    };

    const atr = new ATR(atrInput);
    const atrResult = atr.result;
    
    if (!atrResult || atrResult.length === 0) {
      throw new Error('Failed to calculate ATR');
    }

    const lastATR = atrResult[atrResult.length - 1];
    const currentPrice = candles[candles.length - 1].close;
    
    return (lastATR / currentPrice) * 100;
  }

  determineMarketBias(currentPrice, bbValues) {
    const positionInBands = (currentPrice - bbValues.lower) / (bbValues.upper - bbValues.lower);
    
    if (positionInBands > 0.7) {
      return 'bullish';
    } else if (positionInBands < 0.3) {
      return 'bearish';
    }
    return 'neutral';
  }

  determineVolatilityRegime(bbValues, currentPrice) {
    const bbWidthPercent = bbValues.width * 100;
    
    if (bbWidthPercent < 2) {
      return 'low';
    } else if (bbWidthPercent > 6) {
      return 'high';
    }
    return 'normal';
  }

  calculateBaseRange(bbValues, atrPercent) {
    const bbRange = bbValues.width * 100;
    const atrRange = atrPercent * 2;
    
    return (bbRange + atrRange) / 2;
  }

  applyVolatilityAdjustments(baseRange, bbWidth, atrPercent) {
    const volatilityFactor = Math.sqrt(bbWidth * 100);
    const atrAdjustment = 1 + (atrPercent - 2) * 0.1;
    
    let adjustedRange = baseRange * volatilityFactor * atrAdjustment;
    
    if (bbWidth < 0.02) {
      adjustedRange *= 1.5;
    } else if (bbWidth > 0.06) {
      adjustedRange *= 0.8;
    }
    
    return adjustedRange;
  }

  applyMarketBias(currentPrice, rangePercent, marketBias) {
    let upperMultiplier = 1;
    let lowerMultiplier = 1;
    
    switch (marketBias) {
      case 'bullish':
        upperMultiplier = 1.2;
        lowerMultiplier = 0.8;
        break;
      case 'bearish':
        upperMultiplier = 0.8;
        lowerMultiplier = 1.2;
        break;
      default:
        break;
    }
    
    const upperBound = currentPrice * (1 + (rangePercent * upperMultiplier) / 200);
    const lowerBound = currentPrice * (1 - (rangePercent * lowerMultiplier) / 200);
    
    return { upperBound, lowerBound };
  }

  enforceRangeLimits(rangePercent) {
    return Math.max(
      this.config.limits.minRangePercent,
      Math.min(this.config.limits.maxRangePercent, rangePercent)
    );
  }

  calculateConfidence(dataPoints, bbWidth) {
    const dataConfidence = Math.min(dataPoints / 100, 1);
    const volatilityConfidence = 1 - Math.abs(bbWidth - 0.04) / 0.04;
    
    return parseFloat((dataConfidence * volatilityConfidence).toFixed(2));
  }

  getBBPosition(currentPrice, bbValues) {
    if (currentPrice > bbValues.upper) {
      return 'above_upper';
    } else if (currentPrice > bbValues.middle) {
      return 'above_middle';
    } else if (currentPrice > bbValues.lower) {
      return 'below_middle';
    }
    return 'below_lower';
  }

  detectMarketCondition(priceData, bbValues, atrPercent) {
    const recentPrices = priceData.slice(-20).map(c => c.close);
    const priceChanges = [];
    
    for (let i = 1; i < recentPrices.length; i++) {
      priceChanges.push((recentPrices[i] - recentPrices[i-1]) / recentPrices[i-1]);
    }
    
    const avgChange = _mean(priceChanges);
    // Calculate standard deviation manually
    const mean = avgChange;
    const squaredDiffs = priceChanges.map(val => Math.pow(val - mean, 2));
    const variance = _mean(squaredDiffs);
    const volatility = Math.sqrt(variance);
    
    if (Math.abs(avgChange) > 0.02 && volatility < 0.01) {
      return 'trending';
    } else if (volatility > 0.02) {
      return 'volatile';
    }
    return 'ranging';
  }
}

export default RangeCalculator;