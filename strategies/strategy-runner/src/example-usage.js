const DeltaNeutralStrategy = require('./strategies/DeltaNeutralStrategy.js');
const rangeConfig = require('../config/rangeConfig.js');

/**
 * Example usage of the Adaptive Range Strategy with Bollinger Bands and ATR
 */
async function main() {
  console.log('=== Delta Neutral Strategy with Adaptive Range ===\n');
  
  // Create strategy instance with custom configuration
  const strategy = new DeltaNeutralStrategy({
    pair: 'SOL/USDT',
    timeframe: '4h',
    positionSize: 10000, // $10k position
    rebalanceCheckInterval: 300000, // Check every 5 minutes
    rangeCalculator: {
      bollinger: {
        period: 21,
        stdDev: 2
      },
      atr: {
        period: 14
      }
    }
  });
  
  try {
    // Initialize position
    console.log('Initializing delta-neutral position...');
    const result = await strategy.initializePosition();
    
    console.log('\nPosition initialized successfully!');
    console.log(`Range: ${result.range.lowerBound} - ${result.range.upperBound} (${result.range.rangePercent}%)`);
    console.log(`Market Bias: ${result.range.marketBias}`);
    console.log(`Volatility: ${result.range.volatilityRegime}`);
    console.log(`Confidence: ${result.range.confidence}`);
    
    // Let it run for demonstration
    console.log('\nStrategy is now monitoring for rebalance conditions...');
    console.log('Press Ctrl+C to stop\n');
    
    // Set up graceful shutdown
    process.on('SIGINT', async () => {
      console.log('\n\nStopping strategy...');
      await strategy.stop();
      
      // Get final stats
      const status = strategy.getStatus();
      console.log('\nFinal Statistics:');
      console.log(`Total Rebalances: ${status.rebalanceStats.totalRebalances}`);
      console.log(`Success Rate: ${(status.rebalanceStats.successRate * 100).toFixed(1)}%`);
      console.log(`Avg Execution Time: ${status.rebalanceStats.avgExecutionTime.toFixed(0)}ms`);
      
      process.exit(0);
    });
    
    // Keep process alive
    await new Promise(() => {});
    
  } catch (error) {
    console.error('Strategy failed:', error);
    process.exit(1);
  }
}

// Example: Calculate range for a specific pair
async function calculateRangeExample() {
  const RangeCalculator = require('./services/RangeCalculator.js');
  const PriceDataService = require('./services/PriceDataService.js');
  
  const calculator = new RangeCalculator();
  const priceService = new PriceDataService();
  
  try {
    // Fetch price data
    const priceData = await priceService.fetchOHLCV('SOL/USDT', '4h', 100);
    
    // Calculate optimal range
    const range = await calculator.calculateOptimalRange('SOL/USDT', '4h', priceData);
    
    console.log('\nOptimal Range Calculation:');
    console.log(`Current Price: ${range.centerPrice}`);
    console.log(`Range: ${range.lowerBound} - ${range.upperBound}`);
    console.log(`Range Width: ${range.rangePercent}%`);
    console.log(`Market Bias: ${range.marketBias}`);
    console.log(`Volatility: ${range.volatilityRegime}`);
    console.log(`BB Width: ${(range.metadata.bbWidth * 100).toFixed(2)}%`);
    console.log(`ATR: ${range.metadata.atrPercent.toFixed(2)}%`);
    
  } catch (error) {
    console.error('Failed to calculate range:', error);
  }
}

// Example: Check rebalance conditions
async function checkRebalanceExample() {
  const RebalanceManager = require('./services/RebalanceManager.js');
  const RangeCalculator = require('./services/RangeCalculator.js');
  
  const calculator = new RangeCalculator();
  const rebalanceManager = new RebalanceManager(calculator);
  
  // Mock position
  const position = {
    range: {
      upperBound: 105,
      lowerBound: 95
    },
    lastRebalanceTime: Date.now() - 3600000, // 1 hour ago
    lastBBPosition: 'above_middle',
    unrealizedPnL: 150,
    estimatedGasCost: 10
  };
  
  // Check various price scenarios
  const scenarios = [
    { price: 100, desc: 'Price in middle of range' },
    { price: 104.5, desc: 'Price near upper bound' },
    { price: 95.5, desc: 'Price near lower bound' },
    { price: 106, desc: 'Price outside range' }
  ];
  
  console.log('\nRebalance Condition Checks:');
  for (const scenario of scenarios) {
    const { shouldRebalance, reason } = rebalanceManager.shouldRebalance(
      scenario.price,
      position
    );
    
    console.log(`\n${scenario.desc} (${scenario.price}):`);
    console.log(`Should Rebalance: ${shouldRebalance}`);
    if (reason) console.log(`Reason: ${reason}`);
  }
}

// Run the example based on command line argument
const args = process.argv.slice(2);
if (args[0] === 'range') {
  calculateRangeExample();
} else if (args[0] === 'rebalance') {
  checkRebalanceExample();
} else {
  main();
}

module.exports = { main, calculateRangeExample, checkRebalanceExample };