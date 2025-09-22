import { EventEmitter } from 'events';

/**
 * Base class for all trading strategies
 */
export class StrategyBase extends EventEmitter {
    constructor(config, logger, exchangeService) {
        super();
        this.config = config;
        this.logger = logger;
        this.exchangeService = exchangeService;
        this.isRunning = false;
        this.intervalId = null;
        this.stats = {
            startTime: null,
            trades: 0,
            profit: 0,
            errors: 0
        };
    }

    /**
     * Initialize the strategy - to be implemented by subclasses
     */
    async initialize() {
        throw new Error('initialize() must be implemented by strategy subclass');
    }

    /**
     * Execute the strategy logic - to be implemented by subclasses
     */
    async execute() {
        throw new Error('execute() must be implemented by strategy subclass');
    }

    /**
     * Clean up resources - to be implemented by subclasses
     */
    async cleanup() {
        throw new Error('cleanup() must be implemented by strategy subclass');
    }

    /**
     * Start the strategy
     */
    async start() {
        if (this.isRunning) {
            throw new Error('Strategy is already running');
        }

        this.logger.info(`Starting Starting strategy: ${this.constructor.name}`);
        
        try {
            await this.initialize();
            this.isRunning = true;
            this.stats.startTime = new Date();
            
            // Start the execution loop
            this.intervalId = setInterval(async () => {
                try {
                    await this.execute();
                } catch (error) {
                    this.stats.errors++;
                    this.logger.error(`Error: Strategy execution error: ${error.message}`);
                }
            }, this.config.executionInterval || 30000); // Default 30 seconds

            this.logger.info(` Strategy started successfully`);
        } catch (error) {
            this.logger.error(`Error: Failed to start strategy: ${error.message}`);
            throw error;
        }
    }

    /**
     * Stop the strategy
     */
    async stop() {
        if (!this.isRunning) {
            return;
        }

        this.logger.info(`Stopping Stopping strategy: ${this.constructor.name}`);
        
        this.isRunning = false;
        
        if (this.intervalId) {
            clearInterval(this.intervalId);
            this.intervalId = null;
        }

        try {
            await this.cleanup();
            this.logger.info(` Strategy stopped successfully`);
        } catch (error) {
            this.logger.error(`Warning: Error during strategy cleanup: ${error.message}`);
        }
    }

    /**
     * Get strategy status
     */
    getStatus() {
        return {
            name: this.constructor.name,
            isRunning: this.isRunning,
            stats: {
                ...this.stats,
                uptime: this.stats.startTime ? Date.now() - this.stats.startTime : 0
            }
        };
    }

    /**
     * Update strategy configuration
     */
    updateConfig(newConfig) {
        this.config = { ...this.config, ...newConfig };
        this.logger.info(`Config Strategy configuration updated`);
    }
}