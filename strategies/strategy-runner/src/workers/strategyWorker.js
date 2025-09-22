import { parentPort, workerData } from 'worker_threads';
import { createLogger } from '../utils/logger.js';
import { ExchangeService } from '../services/ExchangeService.js';
import { MonitoringService } from '../services/MonitoringService.js';

// Import strategy implementations
import { DeltaNeutralStrategyV2 } from '../strategies/DeltaNeutralStrategyV2.js';

/**
 * Strategy Worker - Runs individual strategies in separate threads
 */
class StrategyWorker {
    constructor() {
        const { workerId, strategyConfig, exchangeConfig } = workerData;
        
        this.workerId = workerId;
        this.strategyConfig = strategyConfig;
        this.exchangeConfig = exchangeConfig;
        
        // Initialize logger for this worker
        this.logger = createLogger(`worker-${workerId}`);
        
        // Initialize exchange service
        this.exchangeService = new ExchangeService(exchangeConfig, this.logger);
        
        // Initialize monitoring service
        this.monitoringService = new MonitoringService({
            wsUrl: exchangeConfig?.lighterWsUrl || 'wss://mainnet.zklighter.elliot.ai/stream'
        });
        
        // Strategy instance
        this.strategy = null;
        this.isRunning = false;
        
        this.setupMessageHandlers();
    }

    /**
     * Setup message handlers from main thread
     */
    setupMessageHandlers() {
        if (parentPort) {
            parentPort.on('message', async (message) => {
                try {
                    await this.handleMessage(message);
                } catch (error) {
                    this.sendToParent('error', {
                        message: error.message,
                        stack: error.stack
                    });
                }
            });
        }
    }

    /**
     * Handle messages from main thread
     */
    async handleMessage(message) {
        const { type, data } = message;

        switch (type) {
            case 'start':
                await this.startStrategy();
                break;
            
            case 'stop':
                await this.stopStrategy();
                break;
            
            case 'pause':
                await this.pauseStrategy();
                break;
            
            case 'resume':
                await this.resumeStrategy();
                break;
            
            case 'rebalance':
                await this.rebalanceStrategy(data);
                break;
            
            case 'updateConfig':
                await this.updateStrategyConfig(data);
                break;
            
            case 'getStatus':
                this.sendStatus();
                break;
            
            default:
                this.logger.warn(`Unknown message type: ${type}`);
        }
    }

    /**
     * Create strategy instance based on configuration
     */
    createStrategy() {
        const { strategyType } = this.strategyConfig;

        switch (strategyType) {
            case 'delta-neutral':
                // Use V2 strategy with monitoring service integration
                return new DeltaNeutralStrategyV2(
                    this.strategyConfig,
                    this.logger,
                    this.exchangeService,
                    this.monitoringService
                );
            
            // Add more strategy types here
            case 'arbitrage':
                throw new Error('Arbitrage strategy not implemented yet');
            
            case 'market-making':
                throw new Error('Market making strategy not implemented yet');
            
            default:
                throw new Error(`Unknown strategy type: ${strategyType}`);
        }
    }

    /**
     * Start the strategy
     */
    async startStrategy() {
        if (this.isRunning) {
            throw new Error('Strategy is already running');
        }

        this.logger.info(`Starting Starting strategy worker: ${this.strategyConfig.strategyType}`);
        
        try {
            // Start monitoring service first
            this.logger.info(' Starting monitoring service');
            await this.monitoringService.start();
            
            // Create strategy instance
            this.strategy = this.createStrategy();
            
            // Set up strategy event handlers
            this.setupStrategyHandlers();
            
            // Set up monitoring service event handlers
            this.setupMonitoringHandlers();
            
            // Start the strategy
            await this.strategy.start();
            
            this.isRunning = true;
            this.sendToParent('status', { status: 'running' });
            
            this.logger.info(` Strategy worker started successfully`);
            
        } catch (error) {
            this.logger.error(`Error: Failed to start strategy: ${error.message}`);
            this.sendToParent('error', {
                message: error.message,
                stack: error.stack
            });
            throw error;
        }
    }

    /**
     * Set up strategy event handlers
     */
    setupStrategyHandlers() {
        if (!this.strategy) return;

        // Listen for trade events
        this.strategy.on('trade', (tradeData) => {
            this.sendToParent('trade', tradeData);
        });

        // Listen for error events
        this.strategy.on('error', (error) => {
            this.sendToParent('error', {
                message: error.message,
                stack: error.stack
            });
        });

        // Listen for status updates
        this.strategy.on('statusUpdate', (status) => {
            this.sendToParent('status', status);
        });
    }

    /**
     * Set up monitoring service event handlers
     */
    setupMonitoringHandlers() {
        // Listen for connection events
        this.monitoringService.on('connection:established', () => {
            this.logger.info('Received Monitoring service connected');
            this.sendToParent('monitoring', { status: 'connected' });
        });

        this.monitoringService.on('connection:lost', () => {
            this.logger.warn('Received Monitoring service disconnected');
            this.sendToParent('monitoring', { status: 'disconnected' });
        });

        this.monitoringService.on('connection:failed', () => {
            this.logger.error('Received Monitoring service connection failed');
            this.sendToParent('monitoring', { status: 'failed' });
        });

        // Listen for rebalance events
        this.monitoringService.on('rebalance:triggered', (data) => {
            this.logger.info('Warning: Rebalance triggered by monitoring service', data);
            this.sendToParent('rebalance', data);
        });

        // Listen for health events
        this.monitoringService.on('health:degraded', (data) => {
            this.logger.warn('Warning: Monitoring service health degraded', data);
            this.sendToParent('health', { status: 'degraded', ...data });
        });

        this.monitoringService.on('health:recovered', (data) => {
            this.logger.info(' Monitoring service health recovered', data);
            this.sendToParent('health', { status: 'recovered', ...data });
        });
    }

    /**
     * Stop the strategy
     */
    async stopStrategy() {
        if (!this.isRunning) {
            return;
        }

        this.logger.info(`Stopping Stopping strategy worker`);
        
        try {
            if (this.strategy) {
                await this.strategy.stop();
            }
            
            // Stop monitoring service
            this.logger.info(' Stopping monitoring service');
            await this.monitoringService.stop();
            
            // Clean up exchange service (WebSocket connections)
            this.logger.info(' Cleaning up exchange service');
            if (this.exchangeService && typeof this.exchangeService.cleanup === 'function') {
                this.exchangeService.cleanup();
            }
            
            this.isRunning = false;
            this.sendToParent('status', { status: 'stopped' });
            
            this.logger.info(` Strategy worker stopped successfully`);
            
        } catch (error) {
            this.logger.error(`Error: Error stopping strategy: ${error.message}`);
            this.sendToParent('error', {
                message: error.message,
                stack: error.stack
            });
        }
    }

    /**
     * Pause the strategy
     */
    async pauseStrategy() {
        if (this.strategy && this.strategy.pause) {
            await this.strategy.pause();
            this.sendToParent('status', { status: 'paused' });
            this.logger.info(` Strategy paused`);
        }
    }

    /**
     * Resume the strategy
     */
    async resumeStrategy() {
        if (this.strategy && this.strategy.resume) {
            await this.strategy.resume();
            this.sendToParent('status', { status: 'running' });
            this.logger.info(` Strategy resumed`);
        }
    }

    /**
     * Rebalance the strategy
     */
    async rebalanceStrategy(data) {
        if (!this.strategy) {
            throw new Error('Strategy not initialized');
        }
        
        this.logger.info(`Retry Manual rebalance requested for strategy`);
        
        if (this.strategy.rebalance) {
            // Call the strategy's rebalance method if it exists
            await this.strategy.rebalance({ manual: data?.manual || true });
            this.sendToParent('status', { status: 'rebalanced' });
            this.logger.info(` Strategy rebalanced successfully`);
        } else {
            // For strategies that don't have a specific rebalance method,
            // trigger a position check which will initiate rebalancing if needed
            if (this.strategy.checkAndRebalance) {
                await this.strategy.checkAndRebalance();
                this.sendToParent('status', { status: 'rebalanced' });
                this.logger.info(` Strategy position check and rebalance completed`);
            } else {
                throw new Error('Strategy does not support rebalancing');
            }
        }
    }

    /**
     * Update strategy configuration
     */
    async updateStrategyConfig(newConfig) {
        this.strategyConfig = { ...this.strategyConfig, ...newConfig };
        
        if (this.strategy && this.strategy.updateConfig) {
            await this.strategy.updateConfig(newConfig);
            this.sendToParent('status', { status: 'config-updated' });
            this.logger.info(`Config Strategy configuration updated`);
        }
    }

    /**
     * Send status to parent thread
     */
    sendStatus() {
        const status = {
            workerId: this.workerId,
            isRunning: this.isRunning,
            strategyType: this.strategyConfig.strategyType,
            strategyStatus: this.strategy ? this.strategy.getStatus() : null
        };
        
        this.sendToParent('status', status);
    }

    /**
     * Send message to parent thread
     */
    sendToParent(type, data) {
        if (parentPort) {
            parentPort.postMessage({ type, data });
        }
    }

    /**
     * Send log message to parent
     */
    logToParent(level, message) {
        this.sendToParent('log', { level, message });
    }
}

// Initialize and start the worker
const worker = new StrategyWorker();

// Auto-start the strategy
worker.startStrategy().catch((error) => {
    console.error('Failed to start strategy worker:', error);
    process.exit(1);
});

// Handle process termination
process.on('SIGTERM', async () => {
    await worker.stopStrategy();
    process.exit(0);
});

process.on('SIGINT', async () => {
    await worker.stopStrategy();
    process.exit(0);
});