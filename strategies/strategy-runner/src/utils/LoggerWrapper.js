/**
 * Logger wrapper that provides controlled logging with reduced verbosity
 */

export class LoggerWrapper {
    constructor(logger, config = {}) {
        this.logger = logger;
        this.config = {
            logLevel: process.env.LOG_LEVEL || 'info',
            suppressPatterns: [
                /WebSocket connected/i,
                /Price update/i,
                /Monitoring cycle/i,
                /Strategy status/i,
                /Worker heartbeat/i
            ],
            criticalPatterns: [
                /error/i,
                /failed/i,
                /crashed/i,
                /disconnected/i,
                /rebalance/i
            ],
            ...config
        };
        
        // Track connection states to log only changes
        this.connectionStates = new Map();
    }
    
    /**
     * Log info message with filtering
     * @param {string} message - Log message
     * @param {Object} meta - Additional metadata
     */
    info(message, meta = {}) {
        // Check if message should be suppressed
        if (this.shouldSuppress(message)) {
            return this.debug(message, meta);
        }
        
        // Check connection state changes
        if (this.isConnectionMessage(message)) {
            return this.logConnectionChange(message, meta);
        }
        
        this.logger.info(message, meta);
    }
    
    /**
     * Log error message - always logged
     * @param {string} message - Error message
     * @param {Error|Object} errorOrMeta - Error object or metadata
     */
    error(message, errorOrMeta) {
        this.logger.error(message, errorOrMeta);
    }
    
    /**
     * Log warning message
     * @param {string} message - Warning message
     * @param {Object} meta - Additional metadata
     */
    warn(message, meta = {}) {
        this.logger.warn(message, meta);
    }
    
    /**
     * Log debug message - only in debug mode
     * @param {string} message - Debug message
     * @param {Object} meta - Additional metadata
     */
    debug(message, meta = {}) {
        if (this.config.logLevel === 'debug') {
            this.logger.debug(message, meta);
        }
    }
    
    /**
     * Check if message should be suppressed
     * @param {string} message - Message to check
     * @returns {boolean} Whether to suppress
     */
    shouldSuppress(message) {
        // Always log critical messages
        if (this.config.criticalPatterns.some(pattern => pattern.test(message))) {
            return false;
        }
        
        // Suppress frequent/repetitive messages
        return this.config.suppressPatterns.some(pattern => pattern.test(message));
    }
    
    /**
     * Check if message is about connection state
     * @param {string} message - Message to check
     * @returns {boolean} Whether it's a connection message
     */
    isConnectionMessage(message) {
        return /connected|disconnected|connection/i.test(message);
    }
    
    /**
     * Log connection state changes only
     * @param {string} message - Connection message
     * @param {Object} meta - Additional metadata
     */
    logConnectionChange(message, meta = {}) {
        const connectionKey = meta.service || meta.exchange || 'default';
        const isConnected = /connected|established|online/i.test(message) && 
                           !/disconnected|offline/i.test(message);
        
        const previousState = this.connectionStates.get(connectionKey);
        
        // Only log if state changed
        if (previousState !== isConnected) {
            this.connectionStates.set(connectionKey, isConnected);
            this.logger.info(message, meta);
        } else {
            // Log to debug instead
            this.debug(message, meta);
        }
    }
    
    /**
     * Create a child logger with specific context
     * @param {string} context - Logger context
     * @returns {LoggerWrapper} New logger wrapper instance
     */
    child(context) {
        const childLogger = this.logger.child ? 
            this.logger.child(context) : 
            this.logger;
            
        return new LoggerWrapper(childLogger, this.config);
    }
}

/**
 * Create a logger wrapper instance
 * @param {Object} logger - Base logger instance
 * @param {Object} config - Configuration options
 * @returns {LoggerWrapper} Logger wrapper instance
 */
export function createLoggerWrapper(logger, config = {}) {
    return new LoggerWrapper(logger, config);
}