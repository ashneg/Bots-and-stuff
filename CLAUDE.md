# Fidi Finance - Multi-Strategy Trading Platform Context

## Project Overview
I'm building Fidi Finance, a modular trading platform that runs multiple automated trading strategies across different exchanges. The platform is designed to be language-agnostic because different exchanges have SDKs in different languages (e.g., Hyperliquid uses Go, Lighter uses Python, Meteora uses JavaScript).

## Current Focus: Delta-Neutral Market Making Strategy
We're implementing a delta-neutral market making strategy that:
1. Provides liquidity on Meteora DLMM (Decentralized Liquidity Market Maker)
2. Hedges the position by shorting on Lighter exchange
3. Maintains delta neutrality while earning LP fees and farming Lighter airdrop points

### Strategy Details
- **Initial Capital**: $10k (split between MEME tokens and SOL/USDC)
- **Meteora Side**: Create DLMM positions with ±10% range (will expand to multiple ranges later)
- **Lighter Side**: Short equivalent amounts to maintain delta neutrality
- **Rebalancing**: When price exits the range, close both positions and recreate with new range
- **Goal**: Earn 100-200% APR from LP fees while farming Lighter volume for airdrops

### For MEME/SOL pairs
- We need to hedge BOTH tokens (MEME and SOL)
- Example: 500k MEME + 5 SOL liquidity requires shorting 500k MEME AND 5 SOL

## Architecture Design
## Key Design Principles
1. **Exchange Abstraction**: Strategies don't directly use exchange SDKs. Instead, they call exchange services through a common interface
2. **Microservices**: Each exchange runs as its own service in its native language
3. **Strategy Independence**: Each strategy is self-contained with its own configuration and dependencies
4. **Development First**: Currently focused on testing strategies, not production deployment

## Implementation Status
We're starting with a simple version:
1. First implementing mock exchange services with the right API structure
2. Then building the delta-neutral strategy using these services
3. Starting with simple range-exit rebalancing (not continuous)
4. Will add complexity (multiple ranges, mid-range rebalancing) after basic version works

## Technical Preferences
- Keep code modular and clean
- Prefer explicit error handling
- Use environment variables for configuration
- Log important events for debugging
- Mock external calls during development

## Important Notes
- **Always commit after major changes** - Only commit in `fidiVaults` and `fidi-frontend` folders when changes occur in these folders. The `fidi` folder is for testing only, do not commit there.
- **Remove test and debug files after development/testing is complete** - Clean up any test-*.js, debug-*.js, test_*.py files that were created for testing purposes to keep the codebase clean

## Exchange Service Implementation Details

### Lighter Exchange Integration (COMPLETED)
**Documentation**: https://apibetadocs.lighter.xyz/reference/status  
**SDK Reference**: https://github.com/elliottech/lighter-python  
**Python Examples**: https://github.com/elliottech/lighter-python/tree/main/lighter/models

#### Implementation Status:
1.  **Enhanced LighterClient** (`src/services/LighterClient.js`):
   - Direct API integration with `https://mainnet.zklighter.elliot.ai/api/v1/orderBooks`
   - Proper ID/name binding for frontend dropdown compatibility
   - Support for 21+ trading instruments with comprehensive metadata
   - Limit order functionality (`createLimitOrder`, `cancelLimitOrder`, `getOrderStatus`)
   - Market order functionality (enhanced existing implementation)

2.  **Exchange Service Integration** (`src/services/ExchangeService.js`):
   - `createLighterLimitOrder()` - Create limit orders
   - `cancelLighterLimitOrder()` - Cancel orders  
   - `getLighterOrderStatus()` - Track order status
   - `getLighterInstruments()` - Fetch trading instruments
   - `openLighterShort()` - Market order short positions

3.  **API Endpoint** (`src/StrategyRunnerService.js`):
   - `GET /lighter/instruments` - Enhanced to use LighterClient directly
   - Returns instruments with proper metadata (marketId, fees, volume, precision)
   - Comprehensive error handling and fallback mechanisms

4.  **Frontend Integration** (`fidi-frontend/src/pages/AdminSimple.tsx`):
   - Updated instrument processing for enhanced Lighter API data
   - Proper dropdown binding with marketId and trading parameters
   - Backward compatibility maintained with existing strategy creation

#### Key Features:
- **Real Trading**: Supports authenticated trading via Python service integration
- **Instrument Management**: Fetches live market data from Lighter API
- **Order Types**: Both limit orders and market orders supported
- **Error Handling**: Graceful fallbacks and comprehensive logging
- **Frontend Integration**: Proper ID binding for dropdowns and strategy selection

#### Environment Variables:
```bash
LIGHTER_API_URL=https://mainnet.zklighter.elliot.ai
LIGHTER_API_KEY=your_api_key
LIGHTER_PRIVATE_KEY=your_private_key
LIGHTER_SERVICE_URL=http://localhost:3002  # Python service
```

#### Integration Pattern:
```
Frontend  Strategy Runner API  LighterClient  Lighter API
        
         Python Service (for authenticated operations)
```

## What I Need Help With
I'll be asking you to implement different parts of this system step by step. Each task will be focused on a specific component (like "implement the Meteora exchange service" or "create the rebalancing logic"). The context above should help you understand how each piece fits into the larger system.

**When working on exchange integrations, always reference the implementation patterns established in the Lighter service above.**

## Important Development Guidelines

### Code Documentation Policy
**CRITICAL**: Always add comments on top of functions and code blocks explaining what they do. This helps understand previous implementation context and prevents bugs.

#### Implementation Pattern:
```javascript
/**
 * Creates a market order for buying/selling on Lighter exchange
 * @param {string} symbol - Trading pair (e.g., 'SOL') 
 * @param {string} side - 'buy' or 'sell'
 * @param {number} size - Order size
 * @returns {Object} Order result with transaction details
 */
async function createMarketOrder(symbol, side, size) {
  // Implementation here
}
```

### No Simulation Code Policy
**CRITICAL**: Do not write simulated or mock trading code that could mask real trading failures. Always throw explicit errors when real trading cannot be executed.

#### Why This Matters:
- Simulated code can hide authentication/API issues
- Production systems need to fail fast and clearly
- Testing should validate real trading setup, not mock it
- Silent fallbacks to simulation create false confidence

#### Implementation Pattern:
```javascript
//  BAD - Silent simulation fallback
try {
  const realOrder = await exchangeAPI.createOrder(params);
  return realOrder;
} catch (error) {
  // Bad: Falls back to simulation without clear indication
  return createSimulatedOrder(params);
}

//  GOOD - Explicit error on real trading failure
try {
  const realOrder = await exchangeAPI.createOrder(params);
  return realOrder;
} catch (error) {
  // Good: Throws clear error with troubleshooting info
  throw new Error(`Real trading failed: ${error.message}. Check API credentials and service availability.`);
}
```

#### Test Environment Approach:
- Test endpoints should enforce real trading setup
- Provide helpful error messages with setup instructions
- Use diagnostic endpoints to check trading readiness
- Never mask real trading issues with simulation

This ensures development and production environments behave consistently and issues are caught early.

### No Hardcoded Prices Policy
**CRITICAL**: Never hardcode fallback prices or use cached prices for trading operations. Always fetch real-time prices from the exchange API.

#### Why This Matters:
- Hardcoded prices become stale and can cause significant trading losses
- Market prices can change rapidly, especially for volatile assets
- Using outdated prices can lead to failed orders or unfavorable executions
- It's better to fail an order than to execute with wrong prices

#### Implementation Pattern:
```python
#  BAD - Hardcoded fallback prices
if current_price is None:
    current_price = self.market_prices.get(symbol, 150000)  # Bad: stale price
    
#  GOOD - Fail when price unavailable
if current_price is None:
    return False, {'error': f'Failed to fetch current market price for {symbol}. Cannot execute order with stale prices.'}
```

This ensures orders are only executed with accurate, real-time market data.

Please acknowledge that you understand this context and are ready to help implement specific components of the Fidi Finance platform.