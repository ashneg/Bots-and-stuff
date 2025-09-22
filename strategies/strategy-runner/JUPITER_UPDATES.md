# Jupiter Integration Updates

## Overview
This document describes the updates made to the Jupiter integration in the strategy runner service.

## Changes Summary

### 1. Market Order Updates
- **Previous**: Used `https://api.jup.ag/swap/v1/quote` (deprecated)
- **Current**: Using `https://quote-api.jup.ag/v6/quote` for market orders
- **Method Renamed**: `getQuoteV1()`  `getMarketOrderQuote()`
- **Backward Compatibility**: Legacy methods maintained for existing code

### 2. Limit Order Implementation
- **API Base**: `https://lite-api.jup.ag/trigger/v1`
- **New Methods**:
  - `createLimitOrder()` - Create limit orders with custom parameters
  - `executeLimitOrder()` - Execute signed limit order transactions
  - `signAndExecuteLimitOrder()` - Sign and execute in one step
  - `cancelLimitOrder()` - Cancel existing limit orders
  - `getLimitOrders()` - Retrieve active or historical orders
  - `sendLimitOrderTransaction()` - Alternative direct transaction sending

### 3. ExchangeService Integration
- **New Methods**:
  - `createJupiterLimitOrder()` - High-level limit order creation
  - `cancelJupiterLimitOrder()` - Cancel orders with automatic signing
  - `getJupiterLimitOrders()` - Get orders for configured wallet

### 4. API Endpoints
New REST endpoints added to StrategyRunnerService:
- `POST /jupiter/limit-order` - Create a limit order
- `DELETE /jupiter/limit-order/:orderAddress` - Cancel a limit order
- `GET /jupiter/limit-orders?status=active|history` - Get limit orders

## Usage Examples

### Market Order Swap
```javascript
// Simple market order swap (unchanged from before)
const swapResult = await jupiterClient.swapToToken(
  'USDC',           // From token
  'SOL',            // To token
  100,              // Amount in USD
  { USDC: usdcMint, SOL: solMint }  // Custom mints
);
```

### Create Limit Order
```javascript
// Create a limit order via API
const response = await fetch('http://localhost:3000/jupiter/limit-order', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    inputToken: 'USDC',
    outputToken: 'SOL',
    inputAmount: 100,      // 100 USDC
    outputAmount: 0.5,     // Expecting 0.5 SOL
    inputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    outputMint: 'So11111111111111111111111111111111111111112',
    expiredAt: Math.floor(Date.now() / 1000) + 3600  // 1 hour expiry
  })
});
```

### Cancel Limit Order
```javascript
// Cancel a limit order
const response = await fetch(`http://localhost:3000/jupiter/limit-order/${orderAddress}`, {
  method: 'DELETE'
});
```

### Get Active Orders
```javascript
// Get all active limit orders
const response = await fetch('http://localhost:3000/jupiter/limit-orders?status=active');
const { orders } = await response.json();
```

## Important Notes

1. **Minimum Order Size**: Jupiter limit orders require a minimum of 5 USD value
2. **Wallet Required**: Limit orders require `JUPITER_PRIVATE_KEY` environment variable
3. **Progressive Slippage**: Market orders automatically retry with increasing slippage (0.5%  1%  3%  5%)
4. **Token Decimals**: The system automatically handles decimal conversions for all tokens

## Environment Variables
```bash
# Required for limit orders and market order execution
JUPITER_PRIVATE_KEY=your_base58_private_key

# Optional
JUPITER_SLIPPAGE_BPS=100  # Default slippage in basis points (1%)
```

## Testing
Test scripts are provided:
- `test-jupiter-market-orders.js` - Test market order functionality
- `test-jupiter-limit-orders.js` - Test limit order functionality

## Migration Notes
- Existing code using `swapToToken()` continues to work without changes
- The `getQuoteV1()` method is maintained for backward compatibility
- No changes required to existing strategies using Jupiter swaps