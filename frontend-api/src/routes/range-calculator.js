const express = require('express');
const router = express.Router();
const fetch = require('node-fetch');

/**
 * Range Calculator endpoint - calls the strategy runner service
 * Returns both perpetual and spot (Meteora) ranges
 */
router.post('/range-calculator', async (req, res) => {
  try {
    const { pair, timeframe, bollinger, atr, limits } = req.body;
    
    console.log('Received range calculation request:', { pair, timeframe, bollinger, atr, limits });
    
    // Validate input
    if (!pair || !timeframe) {
      return res.status(400).json({
        success: false,
        error: 'Pair and timeframe are required'
      });
    }
    
    // Call the strategy runner service to get price data and calculate range
    const strategyRunnerUrl = process.env.STRATEGY_RUNNER_URL || 'http://strategy-runner:3000';
    
    // First get price data from strategy runner (it will handle market ID lookup)
    const priceDataResponse = await fetch(`${strategyRunnerUrl}/api/price-data`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        pair,
        timeframe,
        limit: 100
      })
    });
    
    if (!priceDataResponse.ok) {
      const errorData = await priceDataResponse.json();
      throw new Error(errorData.error || 'Failed to fetch price data');
    }
    
    const { priceData } = await priceDataResponse.json();
    
    // Calculate perpetual range using the price data
    const rangeResponse = await fetch(`${strategyRunnerUrl}/api/calculate-range`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        pair,
        timeframe,
        priceData,
        config: {
          bollinger: bollinger || { period: 21, stdDev: 2 },
          atr: atr || { period: 14 },
          ...(limits && { limits })
        }
      })
    });
    
    if (!rangeResponse.ok) {
      const errorData = await rangeResponse.json();
      throw new Error(errorData.error || 'Failed to calculate range');
    }
    
    const rangeResult = await rangeResponse.json();
    
    // Calculate spot range (required)
    const spotRangeResponse = await fetch(`${strategyRunnerUrl}/api/spot-range`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        pair,
        perpetualRange: rangeResult.range
      })
    });
    
    if (!spotRangeResponse.ok) {
      const errorData = await spotRangeResponse.json();
      throw new Error(errorData.error || 'Failed to calculate spot range');
    }
    
    const spotData = await spotRangeResponse.json();
    
    res.json({
      success: true,
      perpetualRange: rangeResult.range,
      meteoraRange: spotData.spotRange,
      spotPerpDelta: spotData.delta,
      priceData: priceData
    });
    
  } catch (error) {
    console.error('Range calculation error:', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Failed to calculate range'
    });
  }
});

module.exports = router;