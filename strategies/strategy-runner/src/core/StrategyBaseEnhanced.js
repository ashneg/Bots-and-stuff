/**
 * Enhanced base strategy class with common functionality extracted
 */

import { EventEmitter } from 'events';
import { createLoggerWrapper } from '../utils/LoggerWrapper.js';
import { createAssetSwapManager } from '../utils/AssetSwapManager.js';

export class StrategyBaseEnhanced extends EventEmitter {
    constructor(config, logger, exchangeService) {
        super();
        
        // Wrap logger for controlled output
        this.logger = createLoggerWrapper(logger);
        this.exchangeService = exchangeService;
        
        // Merge with default config
        this.config = this.mergeConfig(config);
        
        // Common state management
        this.state = {
            status: 'initialized',
            isPaused: false,
            isExecuting: false,
            lastError: null,
            statistics: {
                totalExecutions: 0,
                successfulExecutions: 0,
                failedExecutions: 0,
                totalPnL: 0,
                startTime: Date.now()
            }
        };
        
        // Position tracking
        this.positions = new Map();
        
        // Setup error handling
        this.setupErrorHandling();
    }
    
    /**
     * Merge strategy config with defaults
     * @param {Object} config - User config
     * @returns {Object} Merged config
     */
    mergeConfig(config) {
        return {
            ...this.getDefaultConfig(),
            ...config
        };
    }
    
    /**
     * Get default configuration - to be overridden by subclasses
     * @returns {Object} Default config
     */
    getDefaultConfig() {
        return {
            maxRetries: 3,
            retryDelay: 1000,
            executionInterval: 60000,
            riskLimits: {
                maxPositionSize: 10000,
                maxLeverage: 2,
                maxDrawdown: 0.1
            }
        };
    }
    
    /**
     * Initialize strategy - template method pattern
     */
    async initialize() {
        try {
            this.logger.info(`Initializing ${this.constructor.name}`);
            
            // Common initialization
            await this.validateConfig();
            await this.checkRequirements();
            
            // Strategy-specific initialization
            await this.onInitialize();
            
            this.state.status = 'ready';
            this.emit('initialized');
            
        } catch (error) {
            this.handleError('Initialization failed', error);
            throw error;
        }
    }
    
    /**
     * Execute strategy logic with error handling and state management
     */
    async execute() {
        if (this.state.isPaused || this.state.isExecuting) {
            return;
        }
        
        this.state.isExecuting = true;
        
        try {
            // Pre-execution checks
            await this.preExecutionChecks();
            
            // Execute strategy logic
            const result = await this.onExecute();
            
            // Update statistics
            this.updateStatistics(true, result);
            
            // Post-execution tasks
            await this.postExecution(result);
            
            this.emit('execution-complete', result);
            
        } catch (error) {
            this.updateStatistics(false, error);
            this.handleError('Execution failed', error);
            this.emit('execution-failed', error);
            
        } finally {
            this.state.isExecuting = false;
        }
    }
    
    /**
     * Pause strategy execution
     */
    pause() {
        this.state.isPaused = true;
        this.logger.info('Strategy paused');
        this.emit('paused');
    }
    
    /**
     * Resume strategy execution
     */
    resume() {
        this.state.isPaused = false;
        this.logger.info('Strategy resumed');
        this.emit('resumed');
    }
    
    /**
     * Stop strategy and cleanup
     */
    async stop() {
        try {
            this.logger.info('Stopping strategy...');
            
            // Stop any running tasks
            this.state.status = 'stopping';
            
            // Close all positions
            await this.closeAllPositions();
            
            // Strategy-specific cleanup
            await this.onStop();
            
            this.state.status = 'stopped';
            this.emit('stopped');
            
        } catch (error) {
            this.handleError('Stop failed', error);
            throw error;
        }
    }
    
    /**
     * Get strategy status and statistics
     * @returns {Object} Status information
     */
    getStatus() {
        const uptime = Date.now() - this.state.statistics.startTime;
        const successRate = this.state.statistics.totalExecutions > 0
            ? this.state.statistics.successfulExecutions / this.state.statistics.totalExecutions
            : 0;
        
        return {
            name: this.constructor.name,
            status: this.state.status,
            isPaused: this.state.isPaused,
            isExecuting: this.state.isExecuting,
            config: this.getSafeConfig(),
            statistics: {
                ...this.state.statistics,
                uptime,
                successRate,
                uptimeHours: (uptime / 3600000).toFixed(2)
            },
            positions: Array.from(this.positions.values()),
            lastError: this.state.lastError
        };
    }
    
    /**
     * Get config without sensitive data
     * @returns {Object} Safe config
     */
    getSafeConfig() {
        const { apiKey, privateKey, ...safeConfig } = this.config;
        return safeConfig;
    }
    
    /**
     * Validate configuration
     * @throws {Error} If config is invalid
     */
    async validateConfig() {
        // Override in subclass for specific validation
    }
    
    /**
     * Check strategy requirements
     * @throws {Error} If requirements not met
     */
    async checkRequirements() {
        // Override in subclass
    }
    
    /**
     * Pre-execution checks
     * @throws {Error} If checks fail
     */
    async preExecutionChecks() {
        // Check risk limits
        const totalPositionSize = Array.from(this.positions.values())
            .reduce((sum, pos) => sum + Math.abs(pos.size), 0);
            
        if (totalPositionSize > this.config.riskLimits.maxPositionSize) {
            throw new Error(`Position size exceeds limit: ${totalPositionSize} > ${this.config.riskLimits.maxPositionSize}`);
        }
    }
    
    /**
     * Post-execution tasks
     * @param {Object} result - Execution result
     */
    async postExecution(result) {
        // Update positions
        if (result && result.positions) {
            for (const position of result.positions) {
                this.positions.set(position.id, position);
            }
        }
    }
    
    /**
     * Close all open positions
     */
    async closeAllPositions() {
        const closePromises = [];
        
        for (const [id, position] of this.positions) {
            closePromises.push(this.closePosition(position));
        }
        
        await Promise.all(closePromises);
        this.positions.clear();
    }
    
    /**
     * Close a specific position
     * @param {Object} position - Position to close
     */
    async closePosition(position) {
        try {
            await this.onClosePosition(position);
            this.positions.delete(position.id);
        } catch (error) {
            this.logger.error(`Failed to close position ${position.id}`, error);
            throw error;
        }
    }
    
    /**
     * Update execution statistics
     * @param {boolean} success - Whether execution succeeded
     * @param {any} result - Execution result or error
     */
    updateStatistics(success, result) {
        this.state.statistics.totalExecutions++;
        
        if (success) {
            this.state.statistics.successfulExecutions++;
            if (result && result.pnl) {
                this.state.statistics.totalPnL += result.pnl;
            }
        } else {
            this.state.statistics.failedExecutions++;
        }
    }
    
    /**
     * Setup error handling
     */
    setupErrorHandling() {
        this.on('error', (error) => {
            this.handleError('Strategy error', error);
        });
        
        process.on('unhandledRejection', (error) => {
            this.handleError('Unhandled rejection', error);
        });
    }
    
    /**
     * Handle errors consistently
     * @param {string} context - Error context
     * @param {Error} error - Error object
     */
    handleError(context, error) {
        this.state.lastError = {
            message: error.message,
            context,
            timestamp: new Date().toISOString()
        };
        
        this.logger.error(context, error);
    }
    
    /**
     * Retry an operation with exponential backoff
     * @param {Function} operation - Operation to retry
     * @param {number} maxRetries - Maximum retry attempts
     * @returns {Promise<any>} Operation result
     */
    async retryOperation(operation, maxRetries = this.config.maxRetries) {
        let lastError;
        
        for (let attempt = 1; attempt <= maxRetries; attempt++) {
            try {
                return await operation();
            } catch (error) {
                lastError = error;
                
                if (attempt < maxRetries) {
                    const delay = this.config.retryDelay * Math.pow(2, attempt - 1);
                    await this.sleep(delay);
                }
            }
        }
        
        throw lastError;
    }
    
    /**
     * Sleep helper
     * @param {number} ms - Milliseconds to sleep
     * @returns {Promise<void>}
     */
    sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }
    
    // Abstract methods to be implemented by subclasses
    async onInitialize() {
        throw new Error('onInitialize must be implemented by subclass');
    }
    
    async onExecute() {
        throw new Error('onExecute must be implemented by subclass');
    }
    
    async onStop() {
        // Optional override
    }
    
    async onClosePosition(position) {
        // Optional override
    }
}