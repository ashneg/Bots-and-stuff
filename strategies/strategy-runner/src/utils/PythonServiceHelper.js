import { createLogger } from './logger.js';
import { createPythonServiceClient } from './ApiClient.js';
import { validateRequired } from './validation.js';

const logger = createLogger('python-service-helper');

/**
 * Helper class for Python service operations with standard error handling
 */
export class PythonServiceHelper {
    constructor(serviceUrl) {
        this.client = createPythonServiceClient(serviceUrl);
    }

    /**
     * Create an order through Python service
     * @param {object} params - Order parameters
     * @param {string} params.symbol - Trading symbol
     * @param {number} params.size - Order size
     * @param {string} params.side - Order side (buy/sell)
     * @param {string} orderType - Type of order (market/limit)
     * @returns {Promise<object>} Formatted order result
     */
    async createOrder(params, orderType = 'market') {
        validateRequired(params, ['symbol', 'size', 'side'], 'Order parameters');

        logger.info(`Starting Creating ${params.side.toUpperCase()} ${orderType} order via Python service`, params);

        try {
            const data = await this.client.post('/order', params);

            if (!data.success) {
                throw new Error(data.error || 'Python service error');
            }

            const order = data.order;
            
            // Format response to match expected structure for positions
            const orderResult = this.formatOrderResponse(order, params);
            
            logger.info(` REAL ${orderType} order created successfully`, {
                orderId: orderResult.orderId,
                symbol: params.symbol,
                size: params.size,
                entryPrice: orderResult.entryPrice,
                transaction: orderResult.transaction
            });

            return orderResult;
        } catch (error) {
            logger.error(`Error: ${orderType} order creation failed:`, error);
            this.throwWithHelpfulError(error);
        }
    }

    /**
     * Create a limit order through Python service
     * @param {object} params - Order parameters
     * @returns {Promise<object>} Formatted order result
     */
    async createLimitOrder(params) {
        validateRequired(params, ['symbol', 'size', 'side', 'price'], 'Limit order parameters');

        logger.info('Starting Creating limit order via Python service', params);

        try {
            const data = await this.client.post('/limit-order', params);

            if (!data.success) {
                throw new Error(data.error || 'Python service error');
            }

            return data.order;
        } catch (error) {
            logger.error('Error: Limit order creation failed:', error);
            this.throwWithHelpfulError(error);
        }
    }

    /**
     * Cancel an order
     * @param {string} orderId - Order ID to cancel
     * @param {string} symbol - Trading symbol
     * @returns {Promise<object>} Cancellation result
     */
    async cancelOrder(orderId, symbol) {
        try {
            const data = await this.client.post('/cancel-order', {
                orderId,
                symbol,
                requireReal: true
            });

            if (!data.success) {
                throw new Error(data.error || 'Failed to cancel order');
            }

            return {
                orderId,
                status: 'cancelled',
                timestamp: new Date(),
                transaction: data.transaction
            };
        } catch (error) {
            logger.error('Error: Order cancellation failed:', error);
            this.throwWithHelpfulError(error);
        }
    }

    /**
     * Get positions from Python service
     * @param {boolean} realOnly - Whether to fetch only real positions
     * @returns {Promise<object[]>} Array of positions
     */
    async getPositions(realOnly = false) {
        try {
            const endpoint = realOnly ? '/real-positions' : '/positions';
            const data = await this.client.get(endpoint);

            if (!data.success) {
                throw new Error(data.error || 'Failed to fetch positions');
            }

            return data.positions || [];
        } catch (error) {
            logger.error('Error: Failed to fetch positions:', error);
            this.throwWithHelpfulError(error);
        }
    }

    /**
     * Close a position
     * @param {string} symbol - Trading symbol
     * @param {object} position - Current position details
     * @returns {Promise<object>} Close result
     */
    async closePosition(symbol, position) {
        try {
            const data = await this.client.post('/close-position', {
                symbol,
                currentPosition: position
            });

            if (!data.success) {
                throw new Error(data.error || 'Failed to close position');
            }

            return data.result;
        } catch (error) {
            logger.error('Error: Position close failed:', error);
            this.throwWithHelpfulError(error);
        }
    }

    /**
     * Format order response to standard position structure
     * @param {object} order - Raw order from Python service
     * @param {object} params - Original order parameters
     * @returns {object} Formatted position object
     */
    formatOrderResponse(order, params) {
        const price = order.avgExecutionPrice || order.price || 0;
        const size = order.size || params.size;
        
        return {
            positionId: order.orderId,
            orderId: order.orderId,
            id: order.orderId,
            type: `lighter_${params.side === 'sell' ? 'short' : 'long'}_real`,
            pair: params.symbol,
            symbol: order.symbol || params.symbol,
            marketId: order.marketId,
            side: params.side,
            size: size,
            amount: size,
            value: size * price,
            entryPrice: price,
            leverage: 10,
            status: order.status || 'pending',
            timestamp: new Date(order.timestamp || Date.now()),
            notional: size * price,
            margin: (size * price) / 10,
            transaction: order.transaction,
            transactionHash: order.transactionHash,
            signature: order.transaction,
            confirmed: true,
            isReal: true,
            isSimulated: false
        };
    }

    /**
     * Throw error with helpful troubleshooting tips
     * @param {Error} error - Original error
     * @throws {Error} Enhanced error with tips
     */
    throwWithHelpfulError(error) {
        let helpfulTips = [];
        
        if (error.message.includes('ECONNREFUSED') || error.message.includes('fetch')) {
            helpfulTips.push(' Start the Lighter Python service: cd exchanges/lighter-service && ./start.sh');
            helpfulTips.push(' Ensure Python service is running on port 3002');
            helpfulTips.push(' Check Python service logs for errors');
        }
        
        if (error.message.includes('authentication') || error.message.includes('SDK authentication')) {
            helpfulTips.push(' Check LIGHTER_API_KEY and LIGHTER_PRIVATE_KEY in .env file');
            helpfulTips.push(' Verify Lighter exchange credentials are valid');
            helpfulTips.push(' Ensure account has trading permissions');
        }

        if (error.message.includes('simulated')) {
            helpfulTips.push(' Real trading is not properly configured');
            helpfulTips.push(' Check Python service authentication');
            helpfulTips.push(' Verify exchange credentials');
        }
        
        const enhancedMessage = helpfulTips.length > 0 
            ? `${error.message}\n\nTroubleshooting tips:\n${helpfulTips.join('\n')}`
            : error.message;
        
        const enhancedError = new Error(enhancedMessage);
        enhancedError.originalError = error;
        throw enhancedError;
    }
}

/**
 * Create a Python service helper instance
 * @param {string} serviceUrl - Python service URL
 * @returns {PythonServiceHelper} Helper instance
 */
export function createPythonServiceHelper(serviceUrl) {
    return new PythonServiceHelper(serviceUrl);
}