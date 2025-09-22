/**
 * Common handler for test trading endpoints to reduce code duplication
 */

import { asyncHandler, createError } from './routeHandler.js';

export class TestEndpointHandler {
    constructor(exchangeService, pythonServiceHelper, logger) {
        this.exchangeService = exchangeService;
        this.pythonServiceHelper = pythonServiceHelper;
        this.logger = logger;
    }
    
    /**
     * Create a test order handler with common validation and error handling
     * @param {string} orderType - Type of order (market/limit)
     * @returns {Function} Express middleware function
     */
    createOrderHandler(orderType) {
        return asyncHandler(async (req, res) => {
            const { symbol, side, size, price, type } = req.body;
            
            // Common validation
            this.validateOrderParams({ symbol, side, size, price, orderType });
            
            // Execute order based on type
            const orderResult = await this.executeOrder({
                orderType,
                symbol,
                side,
                size,
                price,
                type
            });
            
            this.logger.info(` Test ${orderType} order executed`, {
                orderId: orderResult.orderId || orderResult.positionId,
                symbol,
                side,
                size,
                isSimulated: orderResult.isSimulated
            });
            
            return {
                order: orderResult
            };
        }, {
            errorHandler: this.createErrorHandler(orderType)
        });
    }
    
    /**
     * Validate order parameters
     * @param {Object} params - Order parameters
     * @throws {Error} If validation fails
     */
    validateOrderParams({ symbol, side, size, price, orderType }) {
        const errors = [];
        
        if (!symbol) errors.push('symbol is required');
        if (!side) errors.push('side is required');
        if (!size || size <= 0) errors.push('size must be greater than 0');
        
        if (orderType === 'limit' && (!price || price <= 0)) {
            errors.push('price must be greater than 0 for limit orders');
        }
        
        if (side && !['buy', 'sell'].includes(side)) {
            errors.push('side must be "buy" or "sell"');
        }
        
        if (errors.length > 0) {
            const error = new Error(`Invalid order parameters: ${errors.join(', ')}`);
            error.statusCode = 400;
            throw error;
        }
    }
    
    /**
     * Execute order based on type and side
     * @param {Object} params - Order execution parameters
     * @returns {Promise<Object>} Order result
     */
    async executeOrder({ orderType, symbol, side, size, price, type }) {
        // Market orders
        if (orderType === 'market') {
            if (side === 'sell') {
                return await this.exchangeService.openLighterShort({
                    pair: symbol,
                    amount: size
                });
            } else {
                return await this.pythonServiceHelper.createOrder({
                    symbol,
                    size,
                    side: 'buy'
                });
            }
        }
        
        // Limit orders
        if (orderType === 'limit') {
            return await this.exchangeService.createLighterLimitOrder({
                symbol,
                side,
                size,
                price,
                postOnly: true
            });
        }
        
        throw new Error(`Unsupported order type: ${orderType}`);
    }
    
    /**
     * Create error handler with helpful tips
     * @param {string} orderType - Type of order
     * @returns {Function} Error handler function
     */
    createErrorHandler(orderType) {
        return (error, req, res, next) => {
            const tips = this.getHelpfulTips(error.message);
            
            this.logger.error(`Error: Test ${orderType} order failed`, error);
            
            res.status(error.statusCode || 500).json({
                success: false,
                error: `${orderType} order failed: ${error.message}`,
                helpfulTips: tips.length > 0 ? tips : undefined,
                timestamp: new Date().toISOString()
            });
        };
    }
    
    /**
     * Get helpful tips based on error message
     * @param {string} errorMessage - Error message
     * @returns {Array<string>} Array of helpful tips
     */
    getHelpfulTips(errorMessage) {
        const tips = [];
        
        const errorTips = {
            'Python service|ECONNREFUSED|fetch': [
                ' Start the Lighter Python service: cd exchanges/lighter-service && ./start.sh',
                ' Ensure Python service is running on port 3002',
                ' Check Python service logs for authentication issues'
            ],
            'authentication|SDK authentication|API client not available': [
                ' Check LIGHTER_API_KEY and LIGHTER_PRIVATE_KEY in .env file',
                ' Verify Lighter exchange credentials are valid and active',
                ' Ensure signer client is properly authenticated',
                ' Check that account has trading permissions'
            ],
            'Order creation requires authenticated signer client': [
                ' The Python service needs valid Lighter API credentials',
                ' Set up .env file in exchanges/lighter-service/ with API keys',
                ' Restart the Python service after adding credentials'
            ],
            'Insufficient balance': [
                ' Check account balance for the trading pair',
                ' Ensure you have enough funds to place the order',
                ' Verify the correct wallet is connected'
            ]
        };
        
        for (const [pattern, tipList] of Object.entries(errorTips)) {
            if (new RegExp(pattern, 'i').test(errorMessage)) {
                tips.push(...tipList);
                break;
            }
        }
        
        return tips;
    }
    
    /**
     * Create position info handler
     * @returns {Function} Express middleware function
     */
    createPositionHandler() {
        return asyncHandler(async (req, res) => {
            const { symbol } = req.params;
            
            const positions = await this.pythonServiceHelper.getOpenPositions(symbol);
            
            return {
                symbol,
                positions: positions || [],
                count: positions ? positions.length : 0
            };
        });
    }
    
    /**
     * Create balance handler
     * @returns {Function} Express middleware function
     */
    createBalanceHandler() {
        return asyncHandler(async (req, res) => {
            const balances = await this.pythonServiceHelper.getBalance();
            
            return {
                balances: balances || {},
                totalValue: this.calculateTotalValue(balances)
            };
        });
    }
    
    /**
     * Calculate total portfolio value
     * @param {Object} balances - Balance object
     * @returns {number} Total value in USD
     */
    calculateTotalValue(balances) {
        // Simple calculation - in production would need price feeds
        let total = 0;
        if (balances && typeof balances === 'object') {
            for (const [asset, amount] of Object.entries(balances)) {
                if (asset === 'USDC' || asset === 'USDT') {
                    total += Number(amount) || 0;
                }
                // Add other asset valuations here
            }
        }
        return total;
    }
}