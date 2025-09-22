# Testing Lighter Market Maker Service

## 1. Start Dependencies

```bash
# Ensure Redis is running
redis-cli ping

# Ensure Python service is running on port 3002
curl http://localhost:3002/health
```

## 2. Build and Run Go Service

```bash
cd strategies/lighter-market-maker-go
go mod download
go run cmd/server/main.go
```

## 3. Test WebSocket Connection

Check logs for:
```
"WebSocket connected"
```

## 4. Test Redis Commands

Open another terminal:

```bash
# Subscribe to responses
redis-cli subscribe "lighter-mm-responses:test-strategy-1"
```

In a third terminal, send commands:

```bash
# Test UPDATE_RANGE command
redis-cli publish "lighter-mm-commands" '{
  "type": "UPDATE_RANGE",
  "strategyId": "test-strategy-1",
  "symbol": "SOL",
  "ranges": {"lower": 140, "upper": 160},
  "liquidity": 1000,
  "bins": 10,
  "timestamp": 1234567890,
  "requestId": "test-1"
}'

# Test CANCEL_ALL command
redis-cli publish "lighter-mm-commands" '{
  "type": "CANCEL_ALL",
  "strategyId": "test-strategy-1",
  "symbol": "SOL",
  "requestId": "test-2"
}'

# Test GET_STATUS command
redis-cli publish "lighter-mm-commands" '{
  "type": "GET_STATUS",
  "strategyId": "test-strategy-1",
  "symbol": "SOL",
  "requestId": "test-3"
}'
```

## 5. Check Health & Metrics

```bash
# Health check
curl http://localhost:9090/health

# Prometheus metrics
curl http://localhost:9090/metrics | grep lighter_mm
```

## 6. Monitor Logs

Look for:
- Order placement attempts
- WebSocket market data updates
- Command processing confirmations
- Any errors or warnings

## Expected Results

1. WebSocket should connect and receive market data
2. Commands should be processed and responses published
3. Orders should be sent to Python service
4. Health check should show "ok" with ws_connected: true