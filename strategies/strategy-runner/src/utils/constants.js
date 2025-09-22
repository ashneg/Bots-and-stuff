/**
 * Shared constants used across the application
 */

// Strategy Types
export const STRATEGY_TYPES = {
    DELTA_NEUTRAL: 'delta-neutral',
    DELTA_NEUTRAL_V2: 'delta-neutral-v2',
    ARBITRAGE: 'arbitrage',
    MARKET_MAKING: 'market-making'
};

// Strategy States
export const STRATEGY_STATES = {
    IDLE: 'idle',
    RUNNING: 'running',
    PAUSED: 'paused',
    STOPPING: 'stopping',
    STOPPED: 'stopped',
    ERROR: 'error',
    REBALANCING: 'rebalancing'
};

// Order Types
export const ORDER_TYPES = {
    MARKET: 'market',
    LIMIT: 'limit',
    STOP: 'stop',
    STOP_LIMIT: 'stop_limit'
};

// Order Sides
export const ORDER_SIDES = {
    BUY: 'buy',
    SELL: 'sell',
    LONG: 'long',
    SHORT: 'short'
};

// Order Status
export const ORDER_STATUS = {
    PENDING: 'pending',
    OPEN: 'open',
    FILLED: 'filled',
    PARTIALLY_FILLED: 'partially_filled',
    CANCELLED: 'cancelled',
    FAILED: 'failed',
    EXPIRED: 'expired'
};

// Position Types
export const POSITION_TYPES = {
    SPOT: 'spot',
    PERPETUAL: 'perpetual',
    LIQUIDITY: 'liquidity',
    LONG: 'long',
    SHORT: 'short'
};

// Exchange Names
export const EXCHANGES = {
    METEORA: 'meteora',
    LIGHTER: 'lighter',
    JUPITER: 'jupiter',
    MEXC: 'mexc'
};

// Time Constants (in milliseconds)
export const TIME_CONSTANTS = {
    SECOND: 1000,
    MINUTE: 60 * 1000,
    HOUR: 60 * 60 * 1000,
    DAY: 24 * 60 * 60 * 1000
};

// Default Configuration Values
export const DEFAULTS = {
    SLIPPAGE_TOLERANCE: 0.5, // 0.5%
    REBALANCE_THRESHOLD: 5, // 5% out of range
    MIN_POSITION_SIZE: 10, // $10 minimum
    MAX_POSITION_SIZE: 100000, // $100k maximum
    DEFAULT_LEVERAGE: 10,
    DEFAULT_RANGE_PERCENT: 5, // ±5% range
    PRICE_UPDATE_INTERVAL: 5000, // 5 seconds
    POSITION_CHECK_INTERVAL: 10000, // 10 seconds
    REBALANCE_CHECK_INTERVAL: 30000, // 30 seconds
    OUT_OF_RANGE_THRESHOLD: 30000, // 30 seconds
    MIN_SOL_RESERVE: 0.2, // 0.2 SOL for fees
    METEORA_TOTAL_BINS: 69, // Total bins for Meteora positions
    METEORA_BINS_PER_SIDE: 34 // Bins on each side of current price
};

// API Response Status
export const API_STATUS = {
    SUCCESS: 'success',
    ERROR: 'error',
    PENDING: 'pending',
    RATE_LIMITED: 'rate_limited'
};

// WebSocket Events
export const WS_EVENTS = {
    CONNECT: 'connect',
    DISCONNECT: 'disconnect',
    ERROR: 'error',
    MESSAGE: 'message',
    PRICE_UPDATE: 'price:update',
    ORDER_UPDATE: 'order:update',
    POSITION_UPDATE: 'position:update',
    HEARTBEAT: 'heartbeat'
};

// Error Codes
export const ERROR_CODES = {
    VALIDATION_ERROR: 'VALIDATION_ERROR',
    AUTH_ERROR: 'AUTH_ERROR',
    NETWORK_ERROR: 'NETWORK_ERROR',
    EXCHANGE_ERROR: 'EXCHANGE_ERROR',
    INSUFFICIENT_BALANCE: 'INSUFFICIENT_BALANCE',
    ORDER_NOT_FOUND: 'ORDER_NOT_FOUND',
    POSITION_NOT_FOUND: 'POSITION_NOT_FOUND',
    RATE_LIMIT_EXCEEDED: 'RATE_LIMIT_EXCEEDED',
    TIMEOUT: 'TIMEOUT',
    UNKNOWN_ERROR: 'UNKNOWN_ERROR'
};

// Basis Points Constants
export const BPS = {
    ONE_PERCENT: 100, // 1% = 100 basis points
    HUNDRED_PERCENT: 10000 // 100% = 10000 basis points
};

// Regex Patterns
export const PATTERNS = {
    SOLANA_ADDRESS: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/,
    TRANSACTION_HASH: /^[1-9A-HJ-NP-Za-km-z]{87,88}$/,
    NUMERIC: /^\d+(\.\d+)?$/,
    TRADING_PAIR: /^[A-Z]+\/[A-Z]+$/
};

// HTTP Status Codes
export const HTTP_STATUS = {
    OK: 200,
    CREATED: 201,
    BAD_REQUEST: 400,
    UNAUTHORIZED: 401,
    FORBIDDEN: 403,
    NOT_FOUND: 404,
    CONFLICT: 409,
    RATE_LIMITED: 429,
    INTERNAL_ERROR: 500,
    SERVICE_UNAVAILABLE: 503
};