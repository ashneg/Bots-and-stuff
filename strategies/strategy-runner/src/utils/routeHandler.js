/**
 * Route handler utilities for reducing repetitive error handling and response patterns
 */

/**
 * Creates an async route handler with standard error handling
 * @param {Function} handler - The async function to handle the request
 * @param {Object} options - Optional configuration
 * @returns {Function} Express middleware function
 */
export function asyncHandler(handler, options = {}) {
    return async (req, res, next) => {
        try {
            const result = await handler(req, res);
            
            // If handler already sent response, don't send again
            if (res.headersSent) {
                return;
            }
            
            // Standard success response format
            res.json({
                success: true,
                ...result,
                timestamp: new Date().toISOString()
            });
        } catch (error) {
            // If error handler is provided in options, use it
            if (options.errorHandler) {
                return options.errorHandler(error, req, res, next);
            }
            
            // Default error handling
            const statusCode = error.statusCode || 500;
            const errorResponse = {
                success: false,
                error: error.message,
                timestamp: new Date().toISOString()
            };
            
            // Add helpful tips if available
            if (error.tips) {
                errorResponse.helpfulTips = error.tips;
            }
            
            res.status(statusCode).json(errorResponse);
        }
    };
}

/**
 * Creates a standard CRUD route handler for strategy operations
 * @param {Object} config - Configuration for the handler
 * @returns {Function} Express middleware function
 */
export function createStrategyHandler(config) {
    const { operation, workerManager, logger, validateRequest } = config;
    
    return asyncHandler(async (req, res) => {
        const { workerId } = req.params;
        
        // Optional request validation
        if (validateRequest) {
            validateRequest(req);
        }
        
        // Log only significant operations
        if (['rebalance', 'stop', 'create'].includes(operation)) {
            logger.info(`Strategy ${operation} requested`, { workerId });
        }
        
        // Handle worker operations
        if (workerManager && workerId) {
            const success = workerManager.sendToWorker(workerId, {
                type: operation,
                ...req.body
            });
            
            if (!success) {
                const error = new Error('Strategy not found');
                error.statusCode = 404;
                throw error;
            }
        }
        
        return {
            message: `Strategy ${operation}d successfully`
        };
    });
}

/**
 * Validation middleware factory
 * @param {Object} schema - Validation schema
 * @returns {Function} Express middleware function
 */
export function validateRequest(schema) {
    return (req, res, next) => {
        const errors = [];
        
        // Simple validation - can be replaced with Joi or similar
        for (const [field, rules] of Object.entries(schema)) {
            const value = req.body[field];
            
            if (rules.required && !value) {
                errors.push(`${field} is required`);
            }
            
            if (rules.type && value && typeof value !== rules.type) {
                errors.push(`${field} must be of type ${rules.type}`);
            }
            
            if (rules.min && typeof value === 'number' && value < rules.min) {
                errors.push(`${field} must be at least ${rules.min}`);
            }
            
            if (rules.enum && value && !rules.enum.includes(value)) {
                errors.push(`${field} must be one of: ${rules.enum.join(', ')}`);
            }
        }
        
        if (errors.length > 0) {
            return res.status(400).json({
                success: false,
                errors,
                timestamp: new Date().toISOString()
            });
        }
        
        next();
    };
}

/**
 * Create error with helpful tips for common issues
 * @param {string} message - Error message
 * @param {Array<string>} tips - Helpful tips for resolution
 * @param {number} statusCode - HTTP status code
 * @returns {Error} Enhanced error object
 */
export function createError(message, tips = [], statusCode = 500) {
    const error = new Error(message);
    error.statusCode = statusCode;
    error.tips = tips;
    return error;
}