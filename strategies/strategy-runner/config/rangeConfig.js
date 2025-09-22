export default {
  rangeCalculator: {
    bollinger: {
      period: 21,
      stdDev: 2
    },
    atr: {
      period: 14
    },
    timeframes: {
      primary: '4h',
      secondary: '1d'
    },
    limits: {
      minRangePercent: 1.0,
      maxRangePercent: 10.0
    }
  },
  rebalancing: {
    checkInterval: 3600000, // 1 hour in ms
    forceRebalanceHours: 48,
    profitThreshold: 3.0, // 3x gas cost
    criticalThreshold: 0.95, // 95% of range
    optimalThreshold: 0.7 // 70% crossing threshold
  },
  priceData: {
    cacheTimeout: 60000, // 1 minute
    defaultLimit: 100,
    maxCacheSize: 100
  },
  pairs: {
    supported: ['SOL/USDT', 'ETH/USDT', 'BTC/USDT'],
    default: 'SOL/USDT'
  },
  monitoring: {
    logLevel: 'info', // 'debug', 'info', 'warn', 'error'
    metricsInterval: 300000, // 5 minutes
    alertThresholds: {
      maxDrawdown: 0.05, // 5%
      minDelta: -0.02, // -2% delta
      maxDelta: 0.02 // 2% delta
    }
  },
  risk: {
    maxPositionSize: 10000, // USD
    maxLeverage: 3,
    stopLossPercent: 5,
    emergencyExitPercent: 10
  }
};