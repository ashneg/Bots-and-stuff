const express = require('express');
const fetch = require('node-fetch');
const router = express.Router();

const STRATEGY_SERVICE_URL = process.env.STRATEGY_SERVICE_URL || 'http://localhost:3000';

/**
 * Strategy Management Routes for Frontend API
 */

// Get all strategies
router.get('/strategies', async (req, res) => {
  try {
    const response = await fetch(`${STRATEGY_SERVICE_URL}/strategies`);
    const data = await response.json();
    
    if (response.ok) {
      res.json({
        success: true,
        data: data.strategies,
        stats: data.aggregatedStats
      });
    } else {
      res.status(response.status).json({
        success: false,
        error: data.error || 'Failed to fetch strategies'
      });
    }
  } catch (error) {
    console.error('Error fetching strategies:', error);
    res.status(500).json({
      success: false,
      error: 'Internal server error'
    });
  }
});

// Create new strategy
router.post('/strategies', async (req, res) => {
  try {
    const strategyConfig = req.body;
    
    // Validate strategy configuration
    if (!strategyConfig.strategyType || !strategyConfig.name) {
      return res.status(400).json({
        success: false,
        error: 'Missing required fields: strategyType and name'
      });
    }

    const response = await fetch(`${STRATEGY_SERVICE_URL}/strategies`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(strategyConfig)
    });
    
    const data = await response.json();
    
    if (response.ok) {
      res.json({
        success: true,
        workerId: data.workerId,
        message: 'Strategy created successfully'
      });
    } else {
      res.status(response.status).json({
        success: false,
        error: data.error || 'Failed to create strategy'
      });
    }
  } catch (error) {
    console.error('Error creating strategy:', error);
    res.status(500).json({
      success: false,
      error: 'Internal server error'
    });
  }
});

// Get specific strategy
router.get('/strategies/:workerId', async (req, res) => {
  try {
    const { workerId } = req.params;
    
    const response = await fetch(`${STRATEGY_SERVICE_URL}/strategies/${workerId}`);
    const data = await response.json();
    
    if (response.ok) {
      res.json({
        success: true,
        strategy: data.strategy
      });
    } else {
      res.status(response.status).json({
        success: false,
        error: data.error || 'Strategy not found'
      });
    }
  } catch (error) {
    console.error('Error fetching strategy:', error);
    res.status(500).json({
      success: false,
      error: 'Internal server error'
    });
  }
});

// Update strategy configuration
router.put('/strategies/:workerId/config', async (req, res) => {
  try {
    const { workerId } = req.params;
    const newConfig = req.body;
    
    const response = await fetch(`${STRATEGY_SERVICE_URL}/strategies/${workerId}/config`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(newConfig)
    });
    
    const data = await response.json();
    
    if (response.ok) {
      res.json({
        success: true,
        message: 'Configuration updated successfully'
      });
    } else {
      res.status(response.status).json({
        success: false,
        error: data.error || 'Failed to update configuration'
      });
    }
  } catch (error) {
    console.error('Error updating strategy config:', error);
    res.status(500).json({
      success: false,
      error: 'Internal server error'
    });
  }
});

// Pause strategy
router.post('/strategies/:workerId/pause', async (req, res) => {
  try {
    const { workerId } = req.params;
    
    const response = await fetch(`${STRATEGY_SERVICE_URL}/strategies/${workerId}/pause`, {
      method: 'POST'
    });
    
    const data = await response.json();
    
    if (response.ok) {
      res.json({
        success: true,
        message: 'Strategy paused successfully'
      });
    } else {
      res.status(response.status).json({
        success: false,
        error: data.error || 'Failed to pause strategy'
      });
    }
  } catch (error) {
    console.error('Error pausing strategy:', error);
    res.status(500).json({
      success: false,
      error: 'Internal server error'
    });
  }
});

// Resume strategy
router.post('/strategies/:workerId/resume', async (req, res) => {
  try {
    const { workerId } = req.params;
    
    const response = await fetch(`${STRATEGY_SERVICE_URL}/strategies/${workerId}/resume`, {
      method: 'POST'
    });
    
    const data = await response.json();
    
    if (response.ok) {
      res.json({
        success: true,
        message: 'Strategy resumed successfully'
      });
    } else {
      res.status(response.status).json({
        success: false,
        error: data.error || 'Failed to resume strategy'
      });
    }
  } catch (error) {
    console.error('Error resuming strategy:', error);
    res.status(500).json({
      success: false,
      error: 'Internal server error'
    });
  }
});

// Stop strategy
router.delete('/strategies/:workerId', async (req, res) => {
  try {
    const { workerId } = req.params;
    
    const response = await fetch(`${STRATEGY_SERVICE_URL}/strategies/${workerId}`, {
      method: 'DELETE'
    });
    
    const data = await response.json();
    
    if (response.ok) {
      res.json({
        success: true,
        message: 'Strategy stopped successfully'
      });
    } else {
      res.status(response.status).json({
        success: false,
        error: data.error || 'Failed to stop strategy'
      });
    }
  } catch (error) {
    console.error('Error stopping strategy:', error);
    res.status(500).json({
      success: false,
      error: 'Internal server error'
    });
  }
});

// Stop all strategies
router.post('/strategies/stop-all', async (req, res) => {
  try {
    const response = await fetch(`${STRATEGY_SERVICE_URL}/strategies/stop-all`, {
      method: 'POST'
    });
    
    const data = await response.json();
    
    if (response.ok) {
      res.json({
        success: true,
        message: 'All strategies stopped successfully'
      });
    } else {
      res.status(response.status).json({
        success: false,
        error: data.error || 'Failed to stop all strategies'
      });
    }
  } catch (error) {
    console.error('Error stopping all strategies:', error);
    res.status(500).json({
      success: false,
      error: 'Internal server error'
    });
  }
});

// Get aggregated statistics
router.get('/stats', async (req, res) => {
  try {
    const response = await fetch(`${STRATEGY_SERVICE_URL}/stats`);
    const data = await response.json();
    
    if (response.ok) {
      res.json({
        success: true,
        stats: data.stats
      });
    } else {
      res.status(response.status).json({
        success: false,
        error: data.error || 'Failed to fetch statistics'
      });
    }
  } catch (error) {
    console.error('Error fetching stats:', error);
    res.status(500).json({
      success: false,
      error: 'Internal server error'
    });
  }
});

// Strategy templates for frontend
router.get('/strategy-templates', (req, res) => {
  const templates = [
    {
      id: 'delta-neutral',
      name: 'Delta Neutral',
      description: 'Provides liquidity on Meteora DLMM while hedging on Lighter exchange',
      category: 'Market Making',
      riskLevel: 'Low',
      estimatedAPY: '15-25%',
      requiredFields: [
        { name: 'name', type: 'string', label: 'Strategy Name', required: true },
        { name: 'pair', type: 'string', label: 'Trading Pair', default: 'SOL/USDC', required: true },
        { name: 'positionSize', type: 'number', label: 'Position Size', default: 1.0, required: true },
        { name: 'rangePercent', type: 'number', label: 'Range Percentage', default: 5, required: true },
        { name: 'executionInterval', type: 'number', label: 'Execution Interval (ms)', default: 30000 },
        { name: 'maxSlippage', type: 'number', label: 'Max Slippage (%)', default: 0.5 }
      ]
    },
    {
      id: 'arbitrage',
      name: 'Cross-Exchange Arbitrage',
      description: 'Exploits price differences between exchanges',
      category: 'Arbitrage',
      riskLevel: 'Medium',
      estimatedAPY: '8-15%',
      requiredFields: [
        { name: 'name', type: 'string', label: 'Strategy Name', required: true },
        { name: 'baseAsset', type: 'string', label: 'Base Asset', default: 'SOL', required: true },
        { name: 'minProfitThreshold', type: 'number', label: 'Min Profit Threshold (%)', default: 0.5, required: true },
        { name: 'maxPositionSize', type: 'number', label: 'Max Position Size', default: 10, required: true }
      ]
    },
    {
      id: 'market-making',
      name: 'Market Making',
      description: 'Provides liquidity by placing buy and sell orders',
      category: 'Market Making',
      riskLevel: 'Medium',
      estimatedAPY: '12-20%',
      requiredFields: [
        { name: 'name', type: 'string', label: 'Strategy Name', required: true },
        { name: 'symbol', type: 'string', label: 'Trading Symbol', default: 'SOL', required: true },
        { name: 'spread', type: 'number', label: 'Spread (%)', default: 1.0, required: true },
        { name: 'orderSize', type: 'number', label: 'Order Size', default: 0.5, required: true }
      ]
    }
  ];
  
  res.json({
    success: true,
    templates
  });
});

// Wallet balance endpoint
router.get('/wallet/balance', async (req, res) => {
  try {
    const response = await fetch(`${STRATEGY_SERVICE_URL}/wallet/balance`);
    const data = await response.json();
    
    if (response.ok) {
      res.json({
        success: true,
        data: data
      });
    } else {
      res.status(response.status).json({
        success: false,
        error: data.error || 'Failed to fetch wallet balance'
      });
    }
  } catch (error) {
    console.error('Error fetching wallet balance:', error);
    res.status(500).json({
      success: false,
      error: 'Internal server error'
    });
  }
});

// Proxy all other requests to strategy service (lighter, meteora, mexc endpoints)
router.use('/*', async (req, res) => {
  try {
    const targetUrl = `${STRATEGY_SERVICE_URL}${req.originalUrl.replace('/api', '')}`;
    console.log(`Proxying ${req.method} ${req.originalUrl} -> ${targetUrl}`);
    
    const response = await fetch(targetUrl, {
      method: req.method,
      headers: {
        'Content-Type': 'application/json',
        ...req.headers
      },
      body: req.method !== 'GET' ? JSON.stringify(req.body) : undefined
    });
    
    const data = await response.json();
    
    if (response.ok) {
      res.json(data);
    } else {
      res.status(response.status).json(data);
    }
  } catch (error) {
    console.error('Proxy error:', error);
    res.status(500).json({
      success: false,
      error: 'Internal server error'
    });
  }
});

module.exports = router;