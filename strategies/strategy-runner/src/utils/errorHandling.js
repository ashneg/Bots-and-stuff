import { createLogger } from './logger.js';

const logger = createLogger('error-handler');

/**
 * Custom error classes for different error types
 */
export class ServiceError extends Error {
    constructor(message, code, details = {}) {
        super(message);
        this.name = 'ServiceError';
        this.code = code;
        this.details = details;
    }
}

export class ValidationError extends ServiceError {
    constructor(message, details = {}) {
        super(message, 'VALIDATION_ERROR', details);
        this.name = 'ValidationError';
    }
}

export class ExchangeError extends ServiceError {
    constructor(message, exchange, details = {}) {
        super(message, 'EXCHANGE_ERROR', { exchange, ...details });
        this.name = 'ExchangeError';
    }
}

export class AuthenticationError extends ServiceError {
    constructor(message, details = {}) {
        super(message, 'AUTH_ERROR', details);
        this.name = 'AuthenticationError';
    }
}

export class NetworkError extends ServiceError {
    constructor(message, details = {}) {
        super(message, 'NETWORK_ERROR', details);
        this.name = 'NetworkError';
    }
}

/**
 * Standard error response formatter for API endpoints
 * @param {Error} error - Error object
 * @param {string} context - Error context
 * @returns {object} Formatted error response
 */
export function formatErrorResponse(error, context = '') {
    logger.error(`Error in ${context}:`, {
        name: error.name,
        message: error.message,
        code: error.code,
        stack: error.stack
    });

    // Default error response
    let response = {
        success: false,
        error: error.message || 'An unexpected error occurred',
        timestamp: new Date().toISOString()
    };

    // Add error code if available
    if (error.code) {
        response.code = error.code;
    }

    // Add details for service errors
    if (error instanceof ServiceError) {
        response.details = error.details;
    }

    // Add helpful tips for common errors
    const tips = getHelpfulTips(error);
    if (tips.length > 0) {
        response.tips = tips;
    }

    return response;
}

/**
 * Get helpful troubleshooting tips based on error
 * @param {Error} error - Error object
 * @returns {string[]} Array of helpful tips
 */
export function getHelpfulTips(error) {
    const tips = [];
    const errorMessage = error.message?.toLowerCase() || '';

    // Connection errors
    if (errorMessage.includes('econnrefused') || errorMessage.includes('fetch failed')) {
        tips.push('Check if the service is running');
        tips.push('Verify the service URL and port are correct');
        tips.push('Check firewall settings');
    }

    // Authentication errors
    if (errorMessage.includes('authentication') || errorMessage.includes('unauthorized') || 
        errorMessage.includes('api key') || error instanceof AuthenticationError) {
        tips.push('Verify API credentials in .env file');
        tips.push('Check if API key has required permissions');
        tips.push('Ensure credentials are not expired');
    }

    // Python service specific
    if (errorMessage.includes('python service')) {
        tips.push('Start the Python service: cd exchanges/lighter-service && ./start.sh');
        tips.push('Check Python service logs for errors');
    }

    // Rate limiting
    if (errorMessage.includes('rate limit') || errorMessage.includes('too many requests')) {
        tips.push('Reduce request frequency');
        tips.push('Implement request throttling');
        tips.push('Check API rate limits documentation');
    }

    // Invalid parameters
    if (errorMessage.includes('invalid') || errorMessage.includes('validation') || 
        error instanceof ValidationError) {
        tips.push('Check request parameters format');
        tips.push('Verify required fields are provided');
        tips.push('Ensure numeric values are within valid ranges');
    }

    // Network timeouts
    if (errorMessage.includes('timeout') || errorMessage.includes('timed out')) {
        tips.push('Check network connectivity');
        tips.push('Increase timeout duration if needed');
        tips.push('Verify endpoint is responding');
    }

    return tips;
}

/**
 * Wrap async route handler to catch errors
 * @param {Function} handler - Async route handler
 * @returns {Function} Wrapped handler
 */
export function asyncHandler(handler) {
    return async (req, res, next) => {
        try {
            await handler(req, res, next);
        } catch (error) {
            const errorResponse = formatErrorResponse(error, `${req.method} ${req.path}`);
            
            // Determine status code
            let statusCode = 500;
            if (error instanceof ValidationError) {
                statusCode = 400;
            } else if (error instanceof AuthenticationError) {
                statusCode = 401;
            } else if (error.statusCode) {
                statusCode = error.statusCode;
            }

            res.status(statusCode).json(errorResponse);
        }
    };
}

/**
 * Create error with context
 * @param {string} message - Error message
 * @param {string} context - Error context
 * @param {object} details - Additional details
 * @returns {Error} Error with context
 */
export function createContextError(message, context, details = {}) {
    const error = new Error(`[${context}] ${message}`);
    error.context = context;
    error.details = details;
    return error;
}

/**
 * Check if error is retryable
 * @param {Error} error - Error to check
 * @returns {boolean} Whether error is retryable
 */
export function isRetryableError(error) {
    const errorMessage = error.message?.toLowerCase() || '';
    
    // Network errors are usually retryable
    if (error instanceof NetworkError || 
        errorMessage.includes('econnrefused') || 
        errorMessage.includes('etimedout') ||
        errorMessage.includes('network')) {
        return true;
    }

    // Some specific blockchain errors are retryable
    if (errorMessage.includes('blockhash not found') ||
        errorMessage.includes('transaction simulation failed') ||
        errorMessage.includes('insufficient funds for rent')) {
        return true;
    }

    // Rate limiting is retryable after delay
    if (errorMessage.includes('rate limit')) {
        return true;
    }

    // Authentication and validation errors are not retryable
    if (error instanceof AuthenticationError || 
        error instanceof ValidationError) {
        return false;
    }

    return false;
}