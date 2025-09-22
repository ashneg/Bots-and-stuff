# Lighter Market Maker Service (Go)

High-performance market making service for Lighter exchange, written in Go for optimal performance and low latency.

## Features

- **WebSocket Integration**: Real-time market data streaming from Lighter
- **HTTP API Client**: Order management through Python service integration
- **Redis Pub/Sub**: Command processing and event distribution
- **Order Distribution Algorithms**: Linear, Exponential, and Gaussian distributions
- **Performance Optimized**: 
  - Target latency: <100ms
  - Connection pooling
  - Buffer reuse with sync.Pool
  - Efficient data structures (Red-Black trees for order books)
- **Fault Tolerance**: Circuit breaker pattern, automatic reconnection
- **Monitoring**: Prometheus metrics, health checks, structured logging

## Architecture

```
     
   WebSocket       Order Book     
   Manager              Manager        
     
                                
                                
     
     Redis          Distributor   
   Processor                           
     
                                
                                
     
   API Client     Python Service  
                       (Port 3002)     
     
```

## Installation

### Prerequisites

- Go 1.21 or higher
- Redis running on localhost:6379
- Lighter Python service running on localhost:3002

### Build

```bash
go mod download
go build -o lighter-mm cmd/server/main.go
```

### Docker

```bash
docker build -t lighter-market-maker-go .
docker run -p 3004:3004 -p 9090:9090 lighter-market-maker-go
```

## Configuration

Configuration can be set via `config.yaml` or environment variables (prefixed with `LMM_`).

### Key Configuration Options

- `lighter.websocket_url`: Lighter WebSocket endpoint
- `python.base_url`: Python service URL for order operations
- `redis.url`: Redis connection URL
- `performance.batch_size`: Number of orders per batch
- `monitoring.metrics_port`: Prometheus metrics port

## Usage

### Starting the Service

```bash
./lighter-mm
```

### Redis Commands

The service listens on the `lighter-mm-commands` channel for commands:

#### Update Market Maker Range
```json
{
  "type": "UPDATE_RANGE",
  "strategyId": "strategy-123",
  "symbol": "SOL",
  "ranges": {
    "lower": 140,
    "upper": 160
  },
  "liquidity": 10000,
  "bins": 20,
  "timestamp": 1234567890,
  "requestId": "req-123"
}
```

#### Cancel All Orders
```json
{
  "type": "CANCEL_ALL",
  "strategyId": "strategy-123",
  "symbol": "SOL",
  "requestId": "req-124"
}
```

#### Get Status
```json
{
  "type": "GET_STATUS",
  "strategyId": "strategy-123",
  "symbol": "SOL",
  "requestId": "req-125"
}
```

### Monitoring

- Prometheus metrics: `http://localhost:9090/metrics`
- Health check: `http://localhost:9090/health`

## Performance Tuning

### Order Book Optimization

- Uses Red-Black trees for O(log n) operations
- Configurable cache size and pruning intervals
- Pre-allocated buffers for message processing

### Network Optimization

- Connection pooling for HTTP requests
- WebSocket message buffering
- Batch order placement

### Memory Optimization

- sync.Pool for buffer reuse
- Efficient struct packing
- Minimal allocations in hot paths

## Development

### Running Tests

```bash
go test ./...
```

### Benchmarks

```bash
go test -bench=. ./...
```

### Code Structure

- `cmd/server/`: Main application entry point
- `internal/`: Internal packages
  - `websocket/`: WebSocket connection management
  - `api/`: HTTP client for Python service
  - `redis/`: Redis pub/sub processor
  - `orderbook/`: Order book management
  - `distributor/`: Order distribution algorithms
  - `config/`: Configuration management
- `pkg/types/`: Shared types

## Monitoring and Debugging

### Logs

Structured JSON logs with configurable levels:
- `DEBUG`: Detailed execution flow
- `INFO`: Normal operations
- `WARN`: Recoverable issues
- `ERROR`: Failures requiring attention

### Metrics

Key metrics exposed:
- `lighter_mm_orders_total`: Total orders placed
- `lighter_mm_ws_reconnects`: WebSocket reconnection count
- `lighter_mm_orderbook_updates`: Order book update count
- `lighter_mm_command_duration`: Command processing duration

## Production Deployment

### Resource Requirements

- Memory: 512MB-1GB recommended
- CPU: 2 cores recommended
- Network: Low-latency connection to Lighter

### Environment Variables

```bash
export LMM_REDIS_URL=redis://production-redis:6379
export LMM_PYTHON_BASE_URL=http://lighter-python:3002
export LMM_MONITORING_LOG_LEVEL=info
export LMM_PERFORMANCE_BATCH_SIZE=20
```

### Health Checks

The service exposes `/health` endpoint for container orchestration:
```json
{
  "status": "ok",
  "ws_connected": true,
  "timestamp": 1234567890
}
```

## Troubleshooting

### Common Issues

1. **WebSocket Connection Failures**
   - Check network connectivity
   - Verify WebSocket URL
   - Check for rate limiting

2. **Order Placement Failures**
   - Verify Python service is running
   - Check circuit breaker status
   - Review error logs

3. **High Memory Usage**
   - Adjust `orderbook_cache_size`
   - Check for memory leaks with pprof
   - Review buffer pool settings

### Debug Mode

Enable debug logging and pprof:
```yaml
monitoring:
  log_level: debug
  pprof_enabled: true
```

Access pprof at `http://localhost:6060/debug/pprof/`