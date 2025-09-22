# Order Book API Fix Documentation

## Problem Summary

The Lighter REST API's `order_book_details` endpoint only returns market metadata (fees, decimals, etc.), not the actual order book depth with bids and asks. This was causing issues with:
- Grid bot initialization (couldn't get current price)
- Market making strategies
- Any feature requiring real-time price data

## Solution Implemented

### 1. WebSocket Manager (`src/websocket_manager.py`)
- Created a new WebSocket manager that connects to Lighter's WebSocket API
- Maintains real-time order book cache for all subscribed markets
- Automatically reconnects on disconnection
- Provides methods to get order book data and mid prices

### 2. Service Integration
- WebSocket manager is initialized on service startup
- Automatically subscribes to all available markets
- Maintains symbol-to-market-id mapping for easy lookup

### 3. Updated Components
- **handlers.py**: `get_order_book()` now uses WebSocket data
- **grid_trading_manager.py**: `_get_current_price()` uses WebSocket
- **grid_trading_manager_v2.py**: `_get_current_price()` uses WebSocket

## API Response Format

The `/orderbook/{symbol}` endpoint now returns:
```json
{
  "success": true,
  "symbol": "SOL",
  "bids": [{"price": 201.50, "size": 10.5}, ...],
  "asks": [{"price": 201.55, "size": 8.2}, ...],
  "timestamp": "2025-07-23T12:00:00Z",
  "source": "websocket"
}
```

## Key Points

1. **Real-time Data**: Order book data is now real-time via WebSocket
2. **Automatic Subscription**: Service subscribes to all markets on startup
3. **Cache Management**: 5-second cache expiry for stale data protection
4. **Fallback Handling**: Clear error messages when WebSocket data unavailable

## Testing

To verify the fix:
```bash
# Check order book endpoint
curl http://localhost:3002/orderbook/SOL

# Create grid bot (requires WebSocket data)
curl -X POST http://localhost:3002/market-maker/create \
  -H "Content-Type: application/json" \
  -d '{
    "strategyId": "test_grid",
    "symbol": "SOL",
    "lowerPrice": 195,
    "upperPrice": 205,
    "liquidity": 1000,
    "bins": 11,
    "marketMakingType": "grid",
    "gridVersion": "v2"
  }'
```

## Notes

- The Lighter Python SDK doesn't expose the REST endpoint for order book depth
- WebSocket is the only way to get real-time bids/asks from Lighter
- The WebSocket manager handles reconnections automatically
- All grid bots now require WebSocket connection for price discovery