# Frontend Integration Guide for Grid Trading

## Overview

This guide shows how to integrate the Lighter grid trading bot with your frontend application.

## API Endpoints

### 1. Get Available Instruments
```javascript
// Fetch available trading instruments
const response = await fetch('http://localhost:3002/instruments');
const data = await response.json();

// Response format:
{
  "success": true,
  "instruments": [
    {
      "market_id": 0,
      "symbol": "SOL",
      "supported_price_decimals": 3,
      "min_base_amount": "0.1"
    },
    // ... more instruments
  ]
}
```

### 2. Get Current Order Book
```javascript
// Get order book for price reference
const response = await fetch('http://localhost:3002/orderbook/SOL');
const data = await response.json();

// Response format:
{
  "success": true,
  "symbol": "SOL",
  "bids": [{"price": 201.50, "size": 10.5}],
  "asks": [{"price": 201.55, "size": 8.2}],
  "timestamp": "2025-07-23T12:00:00Z",
  "source": "websocket"
}

// Calculate mid price
const midPrice = (data.bids[0].price + data.asks[0].price) / 2;
```

### 3. Create Grid Trading Bot

```javascript
// Grid bot parameters
const gridParams = {
  strategyId: `grid_${Date.now()}`,  // Unique ID
  symbol: 'SOL',                     // Trading symbol
  lowerPrice: midPrice - 5,          // Lower bound
  upperPrice: midPrice + 5,          // Upper bound
  liquidity: 1000,                   // Total liquidity in USD
  bins: 11,                          // Number of grid levels
  marketMakingType: 'grid',          // Type of market making
  gridVersion: 'v2'                  // Use V2 for proper grid logic
};

// Create grid bot
const response = await fetch('http://localhost:3002/market-maker/create', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json'
  },
  body: JSON.stringify(gridParams)
});

const result = await response.json();

// Response format:
{
  "success": true,
  "strategy_id": "grid_1234567890",
  "symbol": "SOL",
  "placed_orders": 10,      // N-1 orders for N levels
  "failed_orders": 0,
  "initial_position": {
    "side": "buy",          // Or "sell" based on price vs midpoint
    "size": 2.5,
    "bins_below": 5,
    "bins_above": 5
  },
  "max_open_orders": 10
}
```

### 4. Monitor Grid Status

```javascript
// Get grid status
const response = await fetch(`http://localhost:3002/grid/${strategyId}/status?version=v2`);
const data = await response.json();

// Response format:
{
  "success": true,
  "strategy_id": "grid_1234567890",
  "active_orders": 10,
  "max_orders": 10,
  "websocket_connected": true,
  "monitoring": true,
  "config": {
    "symbol": "SOL",
    "lower_price": 196.5,
    "upper_price": 206.5,
    "grid_levels": 11
  }
}
```

### 5. Stop Grid Bot

```javascript
// Stop the grid and cancel all orders
const response = await fetch(`http://localhost:3002/grid/${strategyId}/stop`, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({ version: 'v2' })
});

const result = await response.json();

// Response format:
{
  "success": true,
  "strategy_id": "grid_1234567890",
  "cancelled_orders": 10,
  "failed_cancellations": 0
}
```

## React Component Example

```jsx
import React, { useState, useEffect } from 'react';

function GridTradingBot() {
  const [instruments, setInstruments] = useState([]);
  const [selectedSymbol, setSelectedSymbol] = useState('SOL');
  const [gridParams, setGridParams] = useState({
    lowerPrice: 0,
    upperPrice: 0,
    liquidity: 1000,
    bins: 11
  });
  const [activeGrids, setActiveGrids] = useState([]);

  // Fetch instruments on mount
  useEffect(() => {
    fetchInstruments();
  }, []);

  const fetchInstruments = async () => {
    const res = await fetch('http://localhost:3002/instruments');
    const data = await res.json();
    if (data.success) {
      setInstruments(data.instruments);
    }
  };

  const fetchCurrentPrice = async (symbol) => {
    const res = await fetch(`http://localhost:3002/orderbook/${symbol}`);
    const data = await res.json();
    if (data.success && data.bids.length && data.asks.length) {
      const midPrice = (data.bids[0].price + data.asks[0].price) / 2;
      // Auto-set grid range
      setGridParams(prev => ({
        ...prev,
        lowerPrice: Math.floor(midPrice - 5),
        upperPrice: Math.ceil(midPrice + 5)
      }));
    }
  };

  const createGrid = async () => {
    const strategyId = `grid_${Date.now()}`;
    const params = {
      strategyId,
      symbol: selectedSymbol,
      ...gridParams,
      marketMakingType: 'grid',
      gridVersion: 'v2'
    };

    const res = await fetch('http://localhost:3002/market-maker/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params)
    });

    const data = await res.json();
    if (data.success) {
      setActiveGrids([...activeGrids, {
        id: strategyId,
        symbol: selectedSymbol,
        ...data
      }]);
    }
  };

  const stopGrid = async (strategyId) => {
    const res = await fetch(`http://localhost:3002/grid/${strategyId}/stop`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ version: 'v2' })
    });

    const data = await res.json();
    if (data.success) {
      setActiveGrids(activeGrids.filter(g => g.id !== strategyId));
    }
  };

  return (
    <div>
      <h2>Grid Trading Bot</h2>
      
      <div>
        <label>Symbol:</label>
        <select 
          value={selectedSymbol} 
          onChange={(e) => {
            setSelectedSymbol(e.target.value);
            fetchCurrentPrice(e.target.value);
          }}
        >
          {instruments.map(inst => (
            <option key={inst.market_id} value={inst.symbol}>
              {inst.symbol}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label>Lower Price:</label>
        <input 
          type="number" 
          value={gridParams.lowerPrice}
          onChange={(e) => setGridParams({...gridParams, lowerPrice: +e.target.value})}
        />
      </div>

      <div>
        <label>Upper Price:</label>
        <input 
          type="number" 
          value={gridParams.upperPrice}
          onChange={(e) => setGridParams({...gridParams, upperPrice: +e.target.value})}
        />
      </div>

      <div>
        <label>Liquidity (USD):</label>
        <input 
          type="number" 
          value={gridParams.liquidity}
          onChange={(e) => setGridParams({...gridParams, liquidity: +e.target.value})}
        />
      </div>

      <div>
        <label>Grid Levels:</label>
        <input 
          type="number" 
          value={gridParams.bins}
          onChange={(e) => setGridParams({...gridParams, bins: +e.target.value})}
        />
      </div>

      <button onClick={createGrid}>Create Grid Bot</button>

      <div>
        <h3>Active Grids</h3>
        {activeGrids.map(grid => (
          <div key={grid.id}>
            <span>{grid.symbol} - {grid.placed_orders} orders</span>
            <button onClick={() => stopGrid(grid.id)}>Stop</button>
          </div>
        ))}
      </div>
    </div>
  );
}

export default GridTradingBot;
```

## Important Notes

1. **WebSocket Required**: The service must have an active WebSocket connection to provide order book data
2. **Grid Version**: Always use `gridVersion: 'v2'` for proper grid bot logic
3. **Initial Position**: The bot will automatically create an initial position based on current price vs grid midpoint
4. **Order Count**: For N grid levels, the bot maintains N-1 open orders
5. **Automatic Replacement**: When orders execute, they are automatically replaced at the same interval

## Error Handling

Always check the `success` field in responses:

```javascript
if (!data.success) {
  console.error('Operation failed:', data.error);
  // Show error to user
}
```

## Grid Bot Logic

The V2 grid bot implements proper grid trading:
1. Creates a hashmap of all grid levels
2. Calculates initial position based on current price vs midpoint
3. Places orders at intervals between grid levels (not at levels)
4. Monitors trades via WebSocket
5. Replaces executed orders automatically
6. Maintains exactly N-1 open orders for N grid levels