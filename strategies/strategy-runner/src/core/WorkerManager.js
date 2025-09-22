import { Worker } from 'worker_threads';
import { EventEmitter } from 'events';
import { v4 as uuidv4 } from 'uuid';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Manages multiple strategy workers
 */
export class WorkerManager extends EventEmitter {
    constructor(logger) {
        super();
        this.logger = logger;
        this.workers = new Map();
        this.workerStats = new Map();
    }

    /**
     * Create and start a new strategy worker
     */
    async createWorker(strategyConfig) {
        const workerId = uuidv4();
        
        this.logger.info(`Creating worker for strategy: ${strategyConfig.strategyType}`);
        
        try {
            const workerData = {
                workerId,
                strategyConfig,
                exchangeConfig: {
                    lighterServiceUrl: process.env.LIGHTER_SERVICE_URL || 'http://localhost:3002',
                    mexcServiceUrl: process.env.MEXC_SERVICE_URL || 'http://localhost:3004',
                    lighterWsUrl: process.env.LIGHTER_WS_URL || 'wss://mainnet.zklighter.elliot.ai/stream'
                }
            };

            const workerPath = path.join(__dirname, '../workers/strategyWorker.js');
            const worker = new Worker(workerPath, { workerData });

            // Set up worker event handlers
            worker.on('message', (message) => {
                this.handleWorkerMessage(workerId, message);
            });

            worker.on('error', (error) => {
                this.logger.error(`Worker ${workerId} error: ${error.message}`);
                this.emit('workerError', { workerId, error });
            });

            worker.on('exit', (code) => {
                this.logger.info(`Worker ${workerId} exited with code ${code}`);
                this.workers.delete(workerId);
                this.workerStats.delete(workerId);
                this.emit('workerExit', { workerId, code });
            });

            // Store worker reference
            this.workers.set(workerId, {
                worker,
                config: strategyConfig,
                createdAt: new Date(),
                status: 'starting'
            });

            // Initialize worker stats
            this.workerStats.set(workerId, {
                trades: 0,
                profit: 0,
                errors: 0,
                lastActivity: new Date()
            });

            this.logger.info(`Worker ${workerId} created successfully`);
            return workerId;

        } catch (error) {
            this.logger.error(`Failed to create worker: ${error.message}`);
            throw error;
        }
    }

    /**
     * Handle messages from workers
     */
    handleWorkerMessage(workerId, message) {
        const { type, data } = message;

        switch (type) {
            case 'status':
                this.updateWorkerStatus(workerId, data);
                break;
            
            case 'trade':
                this.handleTradeMessage(workerId, data);
                break;
            
            case 'error':
                this.handleErrorMessage(workerId, data);
                break;
            
            case 'log':
                this.logger.info(`[Worker ${workerId}] ${data.message}`);
                break;
            
            default:
                this.logger.warn(`Unknown message type from worker ${workerId}: ${type}`);
        }
    }

    /**
     * Update worker status
     */
    updateWorkerStatus(workerId, statusData) {
        const workerInfo = this.workers.get(workerId);
        if (workerInfo) {
            workerInfo.status = statusData.status;
            this.workers.set(workerId, workerInfo);
        }

        const stats = this.workerStats.get(workerId);
        if (stats) {
            stats.lastActivity = new Date();
            this.workerStats.set(workerId, stats);
        }

        this.emit('workerStatus', { workerId, status: statusData });
    }

    /**
     * Handle trade messages from workers
     */
    handleTradeMessage(workerId, tradeData) {
        const stats = this.workerStats.get(workerId);
        if (stats) {
            stats.trades++;
            stats.profit += tradeData.profit || 0;
            stats.lastActivity = new Date();
            this.workerStats.set(workerId, stats);
        }

        this.logger.info(`Trade executed by worker ${workerId}: ${JSON.stringify(tradeData)}`);
        this.emit('trade', { workerId, trade: tradeData });
    }

    /**
     * Handle error messages from workers
     */
    handleErrorMessage(workerId, errorData) {
        const stats = this.workerStats.get(workerId);
        if (stats) {
            stats.errors++;
            stats.lastActivity = new Date();
            this.workerStats.set(workerId, stats);
        }

        this.logger.error(`Error in worker ${workerId}: ${errorData.message}`);
        this.emit('workerError', { workerId, error: errorData });
    }

    /**
     * Send message to a specific worker
     */
    sendToWorker(workerId, message) {
        const workerInfo = this.workers.get(workerId);
        if (workerInfo) {
            workerInfo.worker.postMessage(message);
            return true;
        }
        return false;
    }

    /**
     * Stop a specific worker
     */
    async stopWorker(workerId) {
        const workerInfo = this.workers.get(workerId);
        if (!workerInfo) {
            throw new Error(`Worker ${workerId} not found`);
        }

        this.logger.info(`Stopping worker ${workerId}`);
        
        // Send stop message to worker
        this.sendToWorker(workerId, { type: 'stop' });
        
        // Give worker time to clean up
        await new Promise(resolve => setTimeout(resolve, 5000));
        
        // Force terminate if still running
        await workerInfo.worker.terminate();
        
        this.workers.delete(workerId);
        this.workerStats.delete(workerId);
        
        this.logger.info(`Worker ${workerId} stopped`);
    }

    /**
     * Stop all workers
     */
    async stopAllWorkers() {
        this.logger.info(`Stopping all ${this.workers.size} workers`);
        
        const stopPromises = [];
        for (const workerId of this.workers.keys()) {
            stopPromises.push(this.stopWorker(workerId));
        }
        
        await Promise.all(stopPromises);
        this.logger.info(`All workers stopped`);
    }

    /**
     * Get all worker statuses
     */
    getWorkerStatuses() {
        const statuses = [];
        
        for (const [workerId, workerInfo] of this.workers.entries()) {
            const stats = this.workerStats.get(workerId);
            
            statuses.push({
                workerId,
                strategyType: workerInfo.config.strategyType,
                status: workerInfo.status,
                createdAt: workerInfo.createdAt,
                stats: stats || {},
                uptime: Date.now() - workerInfo.createdAt.getTime()
            });
        }
        
        return statuses;
    }

    /**
     * Get worker count
     */
    getWorkerCount() {
        return this.workers.size;
    }

    /**
     * Get aggregated stats across all workers
     */
    getAggregatedStats() {
        let totalTrades = 0;
        let totalProfit = 0;
        let totalErrors = 0;
        
        for (const stats of this.workerStats.values()) {
            totalTrades += stats.trades;
            totalProfit += stats.profit;
            totalErrors += stats.errors;
        }
        
        return {
            totalWorkers: this.workers.size,
            totalTrades,
            totalProfit,
            totalErrors
        };
    }
}