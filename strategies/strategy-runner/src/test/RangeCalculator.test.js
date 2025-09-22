const RangeCalculator = require('../services/RangeCalculator.js');

/**
 * Unit tests for RangeCalculator
 */
class RangeCalculatorTest {
  constructor() {
    this.calculator = new RangeCalculator();
    this.testsPassed = 0;
    this.testsFailed = 0;
  }

  /**
   * Run all tests
   */
  async runAllTests() {
    console.log('=== RangeCalculator Tests ===\n');
    
    await this.testBollingerBands();
    await this.testATRCalculation();
    await this.testMarketBiasDetermination();
    await this.testVolatilityRegime();
    await this.testRangeLimits();
    await this.testOptimalRangeCalculation();
    
    console.log(`\n=== Test Summary ===`);
    console.log(`Tests Passed: ${this.testsPassed}`);
    console.log(`Tests Failed: ${this.testsFailed}`);
    console.log(`Total Tests: ${this.testsPassed + this.testsFailed}`);
    
    return this.testsFailed === 0;
  }

  /**
   * Test Bollinger Bands calculation
   */
  async testBollingerBands() {
    console.log('Test: Bollinger Bands Calculation');
    
    try {
      const prices = [100, 102, 101, 103, 104, 102, 105, 103, 104, 106, 105, 107, 106, 108, 107, 109, 108, 110, 109, 111, 110];
      const bb = this.calculator.calculateBollingerBands(prices, 21, 2);
      
      this.assert(bb.upper > bb.middle, 'Upper band should be above middle');
      this.assert(bb.lower < bb.middle, 'Lower band should be below middle');
      this.assert(bb.width > 0, 'Band width should be positive');
      
      console.log(`   BB Values: Upper=${bb.upper.toFixed(2)}, Middle=${bb.middle.toFixed(2)}, Lower=${bb.lower.toFixed(2)}, Width=${(bb.width * 100).toFixed(2)}%`);
      this.testsPassed++;
    } catch (error) {
      console.log(`   Failed: ${error.message}`);
      this.testsFailed++;
    }
  }

  /**
   * Test ATR calculation
   */
  async testATRCalculation() {
    console.log('\nTest: ATR Calculation');
    
    try {
      const candles = this.generateMockCandles(20);
      const atrPercent = this.calculator.calculateATR(candles, 14);
      
      this.assert(atrPercent > 0, 'ATR percentage should be positive');
      this.assert(atrPercent < 100, 'ATR percentage should be less than 100%');
      
      console.log(`   ATR: ${atrPercent.toFixed(2)}%`);
      this.testsPassed++;
    } catch (error) {
      console.log(`   Failed: ${error.message}`);
      this.testsFailed++;
    }
  }

  /**
   * Test market bias determination
   */
  async testMarketBiasDetermination() {
    console.log('\nTest: Market Bias Determination');
    
    try {
      const bbValues = { upper: 110, middle: 100, lower: 90 };
      
      const bullishBias = this.calculator.determineMarketBias(108, bbValues);
      this.assert(bullishBias === 'bullish', 'Should detect bullish bias when price near upper band');
      
      const bearishBias = this.calculator.determineMarketBias(92, bbValues);
      this.assert(bearishBias === 'bearish', 'Should detect bearish bias when price near lower band');
      
      const neutralBias = this.calculator.determineMarketBias(100, bbValues);
      this.assert(neutralBias === 'neutral', 'Should detect neutral bias when price near middle');
      
      console.log('   Market bias detection working correctly');
      this.testsPassed++;
    } catch (error) {
      console.log(`   Failed: ${error.message}`);
      this.testsFailed++;
    }
  }

  /**
   * Test volatility regime determination
   */
  async testVolatilityRegime() {
    console.log('\nTest: Volatility Regime');
    
    try {
      const lowVolBB = { width: 0.015 }; // 1.5%
      const normalVolBB = { width: 0.04 }; // 4%
      const highVolBB = { width: 0.08 }; // 8%
      
      const lowRegime = this.calculator.determineVolatilityRegime(lowVolBB, 100);
      this.assert(lowRegime === 'low', 'Should detect low volatility');
      
      const normalRegime = this.calculator.determineVolatilityRegime(normalVolBB, 100);
      this.assert(normalRegime === 'normal', 'Should detect normal volatility');
      
      const highRegime = this.calculator.determineVolatilityRegime(highVolBB, 100);
      this.assert(highRegime === 'high', 'Should detect high volatility');
      
      console.log('   Volatility regime detection working correctly');
      this.testsPassed++;
    } catch (error) {
      console.log(`   Failed: ${error.message}`);
      this.testsFailed++;
    }
  }

  /**
   * Test range limits enforcement
   */
  async testRangeLimits() {
    console.log('\nTest: Range Limits');
    
    try {
      const tooSmall = this.calculator.enforceRangeLimits(0.5);
      this.assert(tooSmall === 1.0, 'Should enforce minimum range of 1%');
      
      const tooLarge = this.calculator.enforceRangeLimits(15);
      this.assert(tooLarge === 10.0, 'Should enforce maximum range of 10%');
      
      const inRange = this.calculator.enforceRangeLimits(5);
      this.assert(inRange === 5, 'Should not modify range within limits');
      
      console.log('   Range limits enforced correctly');
      this.testsPassed++;
    } catch (error) {
      console.log(`   Failed: ${error.message}`);
      this.testsFailed++;
    }
  }

  /**
   * Test complete optimal range calculation
   */
  async testOptimalRangeCalculation() {
    console.log('\nTest: Optimal Range Calculation');
    
    try {
      const priceData = this.generateMockCandles(100);
      const result = await this.calculator.calculateOptimalRange('TEST/USDT', '4h', priceData);
      
      this.assert(result.upperBound > result.centerPrice, 'Upper bound should be above center');
      this.assert(result.lowerBound < result.centerPrice, 'Lower bound should be below center');
      this.assert(result.rangePercent >= 1.0 && result.rangePercent <= 10.0, 'Range should be within limits');
      this.assert(['bullish', 'bearish', 'neutral'].includes(result.marketBias), 'Valid market bias');
      this.assert(['low', 'normal', 'high'].includes(result.volatilityRegime), 'Valid volatility regime');
      this.assert(result.confidence >= 0 && result.confidence <= 1, 'Confidence should be between 0 and 1');
      
      console.log(`   Optimal range calculated:`);
      console.log(`    Range: ${result.lowerBound.toFixed(2)} - ${result.upperBound.toFixed(2)} (${result.rangePercent.toFixed(2)}%)`);
      console.log(`    Market: ${result.marketBias}, Volatility: ${result.volatilityRegime}`);
      console.log(`    Confidence: ${result.confidence}`);
      this.testsPassed++;
    } catch (error) {
      console.log(`   Failed: ${error.message}`);
      this.testsFailed++;
    }
  }

  /**
   * Helper: Generate mock candle data
   */
  generateMockCandles(count) {
    const candles = [];
    let basePrice = 100;
    
    for (let i = 0; i < count; i++) {
      const change = (Math.random() - 0.5) * 2;
      const open = basePrice;
      const close = basePrice + change;
      const high = Math.max(open, close) + Math.random();
      const low = Math.min(open, close) - Math.random();
      
      candles.push({
        timestamp: Date.now() - (count - i) * 3600000,
        open,
        high,
        low,
        close,
        volume: 1000 + Math.random() * 1000
      });
      
      basePrice = close;
    }
    
    return candles;
  }

  /**
   * Helper: Assert condition
   */
  assert(condition, message) {
    if (!condition) {
      throw new Error(message);
    }
  }
}

// Run tests if executed directly
if (require.main === module) {
  const test = new RangeCalculatorTest();
  test.runAllTests().then(success => {
    process.exit(success ? 0 : 1);
  });
}

module.exports = RangeCalculatorTest;