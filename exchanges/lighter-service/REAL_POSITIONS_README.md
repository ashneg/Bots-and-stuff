# Real Position Fetching Implementation

This document describes the implementation of real position fetching from the Lighter exchange API.

## Overview

The position monitoring system now fetches actual positions from the Lighter exchange using the Lighter Python SDK, in addition to maintaining local position tracking.

## Key Components

### 1. Client Manager (`src/client.py`)
- Added `AccountApi` initialization alongside `OrderApi`
- Provides `get_account_api()` method to access account information

### 2. Position Manager (`src/orders.py`)
- **`_get_real_positions_from_lighter(symbol=None)`**: Fetches real positions from Lighter API using AccountApi
- **`get_positions()`**: Returns merged positions (real + locally tracked)
- **`get_all_positions()`**: Public interface that returns both real and local positions
- **`close_position(symbol)`**: Now checks for real positions first before local tracking

### 3. HTTP Handlers (`src/handlers.py`)
- **`GET /positions`**: Returns all positions (real + local) with metadata
- **`GET /real-positions`**: Returns only real positions from Lighter API (for debugging)

### 4. Service Routes (`src/service.py`)
- Added `/real-positions` endpoint to the route configuration

## API Response Format

### Position Object Structure
```json
{
  "symbol": "SOL",
  "side": "long|short",
  "size": 1.5,
  "entryPrice": 150.0,
  "markPrice": 152.0,
  "unrealizedPnl": 3.0,
  "positionValue": 228.0,
  "marketId": 2,
  "source": "lighter_api",
  "openOrderCount": 0,
  "pendingOrderCount": 0,
  "realizedPnl": 0.0,
  "initialMarginFraction": 0.1
}
```

### Positions Endpoint Response
```json
{
  "success": true,
  "positions": [...],
  "meta": {
    "total_count": 3,
    "real_positions": 2,
    "local_positions": 1
  }
}
```

## Position Sources

- **`lighter_api`**: Real positions fetched from Lighter exchange
- **`local_tracking`**: Positions tracked locally by the service
- **`local_tracking_fallback`**: Local positions when API is unavailable

## Error Handling

The implementation includes comprehensive error handling:

1. **API Unavailable**: Falls back to local tracking only
2. **Authentication Failed**: Logs warnings and returns empty real positions
3. **Invalid Response**: Gracefully handles unexpected API responses
4. **Position Parsing Errors**: Skips invalid positions and continues processing

## Testing

### Test Script
Run the standalone test script:
```bash
cd /path/to/lighter-service
python test_real_positions.py
```

### Service Testing
1. Start the service: `./start.sh`
2. Test endpoints:
   ```bash
   # Get all positions (real + local)
   curl http://localhost:3002/positions
   
   # Get only real positions
   curl http://localhost:3002/real-positions
   ```

### JavaScript Integration
The LighterClient.js has been updated with:
- `getAllPositions()`: Returns merged positions
- `getRealPositions()`: Returns only real positions from API

## Configuration Requirements

Ensure these environment variables are set for real position fetching:
- `LIGHTER_API_KEY`: Your Lighter API key
- `LIGHTER_PRIVATE_KEY`: Your private key for signing requests
- `LIGHTER_ACCOUNT_INDEX`: Account index (default: 0)
- `LIGHTER_API_KEY_INDEX`: API key index (default: 0)

## Monitoring and Logging

The implementation provides detailed logging:
- Position fetching attempts and results
- Error details with full tracebacks
- Position source breakdown (real vs local)
- API authentication status

## Future Enhancements

1. **Position Caching**: Implement caching to reduce API calls
2. **Real-time Updates**: WebSocket integration for live position updates
3. **Position History**: Track position changes over time
4. **Portfolio Metrics**: Calculate portfolio-level statistics