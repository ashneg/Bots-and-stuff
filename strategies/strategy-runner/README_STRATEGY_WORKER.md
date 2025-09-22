# Delta Neutral Strategy Worker

A complete implementation of the delta-neutral market making strategy that integrates Jupiter swaps, Meteora DLMM, and Lighter exchange positions with real-time monitoring.

## What It Does

The strategy worker implements the complete workflow described in the requirements:

1. **Asset Splitting**: Takes base amount (USDC) and splits it 50/50 using Jupiter swaps
2. **Meteora Position**: Creates DLMM position with ±10% range (69 bins total) 
3. **Lighter Hedging**: Opens short positions to hedge the LP exposure
4. **Real-time Monitoring**: Monitors price feeds via WebSocket and tracks position range
5. **Auto-Rebalancing**: Closes positions when out of range for >30 seconds and restarts cycle

## Architecture

```
DeltaNeutralStrategyWorker
 JupiterClient (asset splitting & swaps)
 MeteoraClient (DLMM position management)  
 LighterClient (short position management)
 LighterWebSocketClient (real-time price feeds)
 PositionMonitor (range monitoring & auto-closing)
```

## Key Files

- `workers/DeltaNeutralStrategyWorker.js` - Main orchestrator
- `jupiterClient.js` - Enhanced Jupiter integration with asset splitting
- `meteoraClient.js` - Enhanced Meteora DLMM client with range monitoring
- `services/LighterClient.js` - Lighter exchange integration (uses existing)
- `services/LighterWebSocketClient.js` - Real-time price feed monitoring
- `services/PositionMonitor.js` - Position monitoring and auto-closing logic
- `testStrategyWorker.js` - Test script using real environment values

## Usage

### Running Tests

```bash
# Test individual components only
npm run test:components

# Test full strategy execution (REAL TRADES - BE CAREFUL)
npm run test:worker
```

### Example Strategy Execution

```javascript
import DeltaNeutralStrategyWorker from './workers/DeltaNeutralStrategyWorker.js';

const worker = new DeltaNeutralStrategyWorker();
await worker.start();

const result = await worker.executeStrategy({
  poolAddress: '5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6', // Real Meteora pool
  baseAmount: 10, // $10 USDC
  lighterInstrument: 'SOL', // Short SOL on Lighter
  baseCurrency: 'USDC'
});

console.log('Strategy executed:', result.strategyId);
```

## Real Environment Values Used

The implementation uses **real values from environment variables**:

- **Solana RPC**: `SOLANA_RPC_URL` (Helius mainnet)
- **Meteora**: `METEORA_PRIVATE_KEY` (real wallet)
- **Lighter**: `LIGHTER_API_KEY`, `LIGHTER_PRIVATE_KEY` (real credentials)
- **Jupiter**: `JUPITER_PRIVATE_KEY` (real wallet for swaps)

## Strategy Flow

### 1. Asset Splitting
```javascript
// Split $10 USDC into tokens for the pool
const splitResult = await jupiterClient.splitBaseAsset(
  '5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6', // USDC/SOL pool
  10, // $10 USD
  'USDC'
);
// Result: 5 USDC + $5 worth of SOL
```

### 2. Meteora Position
```javascript
// Create DLMM position with ±10% range
const meteoraResult = await meteoraClient.createPosition(
  poolAddress,
  splitResult.tokenA, // 5 USDC
  splitResult.tokenB  // ~0.05 SOL (depending on price)
);
```

### 3. Lighter Hedging
```javascript
// Short equivalent amounts on Lighter
const hedgeInstruments = [
  { symbol: 'SOL', size: 0.05 } // Short the SOL exposure
];
const lighterPositions = await lighterClient.openShortPositions(hedgeInstruments);
```

### 4. Monitoring & Auto-Close
```javascript
// Monitor via WebSocket - auto-close if out of range >30s
positionMonitor.addStrategy({
  strategyId,
  poolAddress,
  meteoraPosition,
  lighterPositions,
  onPositionOutOfRange: async (id, trigger) => {
    await worker.closeStrategy(id, 'Position out of range');
    // Strategy automatically restarts the cycle
  }
});
```

## Monitoring

The worker provides real-time monitoring:

```javascript
// Get worker status
const status = worker.getStatus();
console.log(status);
// {
//   isRunning: true,
//   activeStrategies: 1,
//   monitoring: { wsConnected: true, outOfRangeTimers: 0 },
//   strategies: { strategy_123: { status: 'active', ... } }
// }
```

## Safety Features

- **Simulation Fallback**: If real APIs fail, creates simulated positions for testing
- **Error Handling**: Comprehensive error handling with cleanup on failures  
- **Graceful Shutdown**: Properly closes all positions on worker shutdown
- **Position Tracking**: Tracks all open positions for proper cleanup
- **WebSocket Reconnection**: Auto-reconnects WebSocket with exponential backoff

## Environment Configuration

Required environment variables:
```bash
# Solana
SOLANA_RPC_URL=https://mainnet.helius-rpc.com/?api-key=YOUR_KEY

# Meteora
METEORA_PRIVATE_KEY=YOUR_PRIVATE_KEY

# Lighter
LIGHTER_API_KEY=YOUR_API_KEY
LIGHTER_PRIVATE_KEY=YOUR_PRIVATE_KEY
LIGHTER_SERVICE_URL=http://localhost:3002

# Jupiter  
JUPITER_PRIVATE_KEY=YOUR_PRIVATE_KEY
JUPITER_SLIPPAGE_BPS=100
```

## Testing

The test script (`testStrategyWorker.js`) demonstrates the complete flow:

1. **Component Tests**: Test each service individually
2. **Integration Test**: Execute full strategy with real API calls
3. **Monitoring Test**: Monitor position for 60 seconds
4. **Cleanup**: Properly close positions and shutdown

** Warning**: The full test executes REAL trades. Use small amounts and ensure you have the necessary tokens/funds.

## Next Steps

1. **Production Deployment**: Add proper database persistence for position tracking
2. **Advanced Monitoring**: Add more sophisticated price analysis and triggers
3. **Multi-Range Strategy**: Implement multiple overlapping ranges for better capital efficiency
4. **Risk Management**: Add position sizing based on portfolio allocation
5. **Performance Tracking**: Add PnL calculation and performance metrics