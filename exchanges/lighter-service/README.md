# Lighter Exchange Service

A modular Python service providing REST API access to Lighter Exchange functionality.

## Architecture

The service is built with a modular architecture:

```
src/
 __init__.py          # Package initialization
 config.py            # Configuration management
 logger.py            # Centralized logging
 client.py            # Lighter client management
 orders.py            # Order and position management
 handlers.py          # HTTP request handlers
 service.py           # Main service application
```

## Features

- **Modular Design**: Clean separation of concerns
- **Comprehensive Logging**: Structured logging with error context
- **Error Handling**: Robust error management throughout
- **Configuration Management**: Environment-based configuration
- **Client Management**: Automatic failover for API key indices
- **Order Management**: Market order execution with simulation fallback
- **Position Tracking**: Basic position management

## API Endpoints

### Health Check
```
GET /health
```

### Markets
```
GET /markets
```
Returns all available trading markets.

### Create Order
```
POST /order
Content-Type: application/json

{
  "symbol": "SOL",
  "size": 1.0,
  "side": "sell"
}
```

### Get Positions
```
GET /positions
```

### Close Position
```
POST /close-position
Content-Type: application/json

{
  "symbol": "SOL"
}
```

## Configuration

The service uses environment variables from the main `.env` file:

- `LIGHTER_API_URL` - Lighter API base URL
- `LIGHTER_API_KEY` - API key for authentication
- `LIGHTER_PRIVATE_KEY` - Private key for signing
- `LIGHTER_ACCOUNT_INDEX` - Account index to use
- `LIGHTER_API_KEY_INDEX` - API key index (auto-failover)
- `LIGHTER_PORT` - Service port (default: 3002)
- `LOG_LEVEL` - Logging level (default: INFO)
- `LOG_TO_FILE` - Enable file logging (default: true)

## Running the Service

### Development
```bash
# Install dependencies and start service
./start.sh
```

### Production
```bash
# Activate virtual environment
source venv/bin/activate

# Start service directly
python main.py
```

## Error Handling

The service includes comprehensive error handling:

- **Configuration Validation**: Checks required environment variables
- **Client Initialization**: Graceful fallback to simulation mode
- **Order Validation**: Input validation and market requirements
- **Request Logging**: All requests logged with timing
- **Error Context**: Detailed error information in logs

## Logging

Logs are written to both console and `service.log` file by default. Log format includes:
- Timestamp
- Log level
- Component name
- Structured message with emojis for visual clarity

## Simulation Mode

When authentication fails or credentials are missing, the service automatically falls back to simulation mode, allowing development and testing without real trades.