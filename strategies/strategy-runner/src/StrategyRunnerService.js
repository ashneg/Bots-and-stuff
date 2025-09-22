/**
 * Refactored Strategy Runner Service with improved modularity and reduced repetition
 * NOTE: Redis pub/sub and Go market maker service are currently disabled.
 */

import express from 'express';
import cors from 'cors';
import { WorkerManager } from './core/WorkerManager.js';
import { createLogger } from './utils/logger.js';
import { createLoggerWrapper } from './utils/LoggerWrapper.js';
import ExchangeService from './services/ExchangeService.js';
import { createPythonServiceHelper } from './utils/PythonServiceHelper.js';
import { getConfig } from './utils/ConfigManager.js';
import { asyncHandler, createStrategyHandler, validateRequest } from './utils/routeHandler.js';
import { TestEndpointHandler } from './utils/TestEndpointHandler.js';

/**
 * Main Strategy Runner Service - Refactored Version
 * Manages multiple strategy workers and provides API endpoints
 */
export class StrategyRunnerService {
    constructor(config = {}) {
        this.config = {
            port: process.env.STRATEGY_RUNNER_PORT || 3000,
            maxWorkers: process.env.MAX_WORKERS || 10,
            ...config
        };

        // Initialize logger with wrapper for controlled logging
        const baseLogger = createLogger('strategy-runner');
        this.logger = createLoggerWrapper(baseLogger);
        
        this.workerManager = new WorkerManager(this.logger);
        this.exchangeService = new ExchangeService();
        this.app = express();
        
        // Initialize Python service helper
        const appConfig = getConfig();
        this.pythonServiceHelper = createPythonServiceHelper(appConfig.lighter.serviceUrl);
        
        // Initialize test endpoint handler
        this.testHandler = new TestEndpointHandler(
            this.exchangeService,
            this.pythonServiceHelper,
            this.logger
        );
        
        this.setupMiddleware();
        this.setupRoutesAsync();
        this.setupWorkerEvents();
    }

    /**
     * Configure Express middleware
     */
    setupMiddleware() {
        // Configure CORS with explicit settings
        this.app.use(cors({
            origin: ['http://localhost:5173', 'http://localhost:5174', 'http://localhost:3000', 'http://localhost:3001'],
            credentials: true,
            methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
            allowedHeaders: ['Content-Type', 'Authorization']
        }));
        this.app.use(express.json());
        
        // Simple request logging - only log non-health check requests
        this.app.use((req, res, next) => {
            if (req.path !== '/health') {
                this.logger.info(`${req.method} ${req.path}`);
            }
            next();
        });
    }

    /**
     * Configure all API routes
     */
    setupRoutesAsync() {
        this.setupHealthRoutes();
        this.setupStrategyRoutes();
        this.setupTestRoutes();
        this.setupExchangeRoutes();
        this.setupUtilityRoutes();
        // Setup range calculator routes asynchronously
        this.setupRangeCalculatorRoutes().catch(error => {
            this.logger.error('Failed to setup range calculator routes', error);
        });
    }

    /**
     * Setup health check endpoints
     */
    setupHealthRoutes() {
        this.app.get('/health', (req, res) => {
            res.json({
                status: 'healthy',
                service: 'strategy-runner',
                timestamp: new Date().toISOString(),
                workers: this.workerManager.getWorkerCount(),
                uptime: process.uptime()
            });
        });
    }

    /**
     * Setup strategy management routes
     */
    setupStrategyRoutes() {
        // Get all strategies
        this.app.get('/strategies', asyncHandler(async (req, res) => {
            const strategies = this.workerManager.getWorkerStatuses();
            const aggregatedStats = this.workerManager.getAggregatedStats();
            
            return { strategies, aggregatedStats };
        }));

        // Create new strategy
        this.app.post('/strategies', 
            validateRequest({
                strategyType: { required: true, type: 'string' },
                config: { required: true, type: 'object' }
            }),
            asyncHandler(async (req, res) => {
                const strategyConfig = req.body;
                
                this.logger.info('Creating new strategy', { 
                    type: strategyConfig.strategyType 
                });
                
                const workerId = await this.workerManager.createWorker(strategyConfig);
                
                return {
                    workerId,
                    message: 'Strategy created successfully'
                };
            })
        );

        // Get single strategy
        this.app.get('/strategies/:workerId', asyncHandler(async (req, res) => {
            const { workerId } = req.params;
            const status = this.workerManager.getWorkerStatus(workerId);
            
            if (!status) {
                const error = new Error('Strategy not found');
                error.statusCode = 404;
                throw error;
            }
            
            return { strategy: status };
        }));

        // Update strategy config
        this.app.put('/strategies/:workerId/config', 
            createStrategyHandler({
                operation: 'updateConfig',
                workerManager: this.workerManager,
                logger: this.logger
            })
        );

        // Strategy control endpoints
        const controlEndpoints = [
            { path: '/pause', operation: 'pause' },
            { path: '/resume', operation: 'resume' },
            { path: '/stop', operation: 'stop' },
            { path: '/rebalance', operation: 'rebalance' }
        ];

        controlEndpoints.forEach(({ path, operation }) => {
            this.app.post(`/strategies/:workerId${path}`, 
                createStrategyHandler({
                    operation,
                    workerManager: this.workerManager,
                    logger: this.logger
                })
            );
        });
    }

    /**
     * Setup test trading endpoints
     */
    setupTestRoutes() {
        // Test endpoints using the handler class
        this.app.post('/test/market-order', 
            this.testHandler.createOrderHandler('market')
        );
        
        this.app.post('/test/limit-order', 
            this.testHandler.createOrderHandler('limit')
        );
        
        this.app.get('/test/positions/:symbol?', 
            this.testHandler.createPositionHandler()
        );
        
        this.app.get('/test/balance', 
            this.testHandler.createBalanceHandler()
        );

        // Cancel order endpoint
        this.app.delete('/test/orders/:orderId', asyncHandler(async (req, res) => {
            const { orderId } = req.params;
            const result = await this.exchangeService.cancelLighterLimitOrder(orderId);
            
            return {
                message: 'Order cancelled successfully',
                orderId,
                result
            };
        }));

        // Close position endpoint
        this.app.post('/test/positions/:symbol/close', asyncHandler(async (req, res) => {
            const { symbol } = req.params;
            const { size } = req.body;
            
            const result = await this.pythonServiceHelper.closePosition({
                symbol,
                size: size || 'all'
            });
            
            return {
                message: 'Position closed successfully',
                symbol,
                result
            };
        }));
    }

    /**
     * Setup exchange-specific routes
     */
    setupExchangeRoutes() {
        // Lighter instruments endpoint
        this.app.get('/lighter/instruments', asyncHandler(async (req, res) => {
            const instruments = await this.exchangeService.getLighterInstruments();
            return { instruments };
        }));

        // Exchange status endpoint
        this.app.get('/exchanges/status', asyncHandler(async (req, res) => {
            const meteora = await this.checkServiceHealth(
                process.env.METEORA_SERVICE_URL || 'http://localhost:3001',
                'Meteora'
            );
            
            const lighter = await this.checkServiceHealth(
                process.env.LIGHTER_SERVICE_URL || 'http://localhost:3002',
                'Lighter'
            );
            
            return {
                exchanges: { meteora, lighter }
            };
        }));
        
        // Jupiter limit order endpoints
        this.app.post('/jupiter/limit-order', asyncHandler(async (req, res) => {
            const result = await this.exchangeService.createJupiterLimitOrder(req.body);
            return result;
        }));
        
        this.app.delete('/jupiter/limit-order/:orderAddress', asyncHandler(async (req, res) => {
            const { orderAddress } = req.params;
            const result = await this.exchangeService.cancelJupiterLimitOrder(orderAddress);
            return result;
        }));
        
        this.app.get('/jupiter/limit-orders', asyncHandler(async (req, res) => {
            const { status = 'active' } = req.query;
            const orders = await this.exchangeService.getJupiterLimitOrders(status);
            return orders;
        }));
    }

    /**
     * Setup utility routes
     */
    setupUtilityRoutes() {
        // List available strategies
        this.app.get('/available-strategies', (req, res) => {
            res.json({
                strategies: [
                    {
                        type: 'delta-neutral',
                        description: 'Delta neutral market making strategy',
                        requiredConfig: ['pair', 'rangePercent', 'amount']
                    },
                    {
                        type: 'delta-neutral-v2',
                        description: 'Enhanced delta neutral strategy with asset swapping',
                        requiredConfig: ['pair', 'originalAsset', 'originalAmount', 'lighterInstrument']
                    }
                ]
            });
        });

        // Worker stats endpoint
        this.app.get('/workers/stats', asyncHandler(async (req, res) => {
            const stats = this.workerManager.getDetailedStats();
            return { stats };
        }));
    }

    /**
     * Setup range calculator routes
     */
    async setupRangeCalculatorRoutes() {
        // Import required services
        const { default: RangeCalculator } = await import('./services/RangeCalculator.js');
        const { default: PriceDataService } = await import('./services/PriceDataService.js');
        const { default: SpotPriceService } = await import('./services/SpotPriceService.js');
        
        // Initialize spot price service
        this.spotPriceService = new SpotPriceService();
        
        // Get price data endpoint
        this.app.post('/api/price-data', asyncHandler(async (req, res) => {
            const { pair, timeframe, limit = 100 } = req.body;
            
            const priceDataService = new PriceDataService();
            const priceData = await priceDataService.fetchOHLCV(pair, timeframe, limit);
            
            return {
                priceData,
                pair,
                timeframe,
                count: priceData.length
            };
        }));
        
        // Calculate range endpoint
        this.app.post('/api/calculate-range', asyncHandler(async (req, res) => {
            const { pair, timeframe, priceData, config } = req.body;
            
            const rangeCalculator = new RangeCalculator(config);
            const range = await rangeCalculator.calculateOptimalRange(pair, timeframe, priceData);
            
            return {
                range,
                config,
                timestamp: new Date().toISOString()
            };
        }));
        
        // Calculate spot range endpoint
        this.app.post('/api/spot-range', asyncHandler(async (req, res) => {
            const { pair, perpetualRange } = req.body;
            
            // Check if spot price service has mapping for this pair
            if (!this.spotPriceService.hasMapping(pair)) {
                throw new Error(`No MEXC spot mapping available for ${pair}`);
            }
            
            // Get current perp price from the perpetual range
            const perpPrice = perpetualRange.centerPrice;
            
            // Get spot/perp delta
            const delta = await this.spotPriceService.getSpotPerpDelta(pair, perpPrice);
            
            // Adjust range for spot
            const spotRange = this.spotPriceService.adjustRangeForSpot(perpetualRange, delta);
            
            return {
                spotRange,
                delta,
                timestamp: new Date().toISOString()
            };
        }));
    }

    /**
     * Setup worker event handlers
     */
    setupWorkerEvents() {
        // Log only significant worker events
        this.workerManager.on('worker-created', (workerId) => {
            this.logger.info('Worker created', { workerId });
        });

        this.workerManager.on('worker-error', (workerId, error) => {
            this.logger.error('Worker error', { workerId, error: error.message });
        });

        this.workerManager.on('worker-stopped', (workerId) => {
            this.logger.info('Worker stopped', { workerId });
        });

        // Handle rebalance events
        this.workerManager.on('rebalance-triggered', (data) => {
            this.logger.info('Rebalance triggered', data);
        });
    }

    /**
     * Check health of an exchange service
     * @param {string} url - Service URL
     * @param {string} name - Service name
     * @returns {Promise<Object>} Health status
     */
    async checkServiceHealth(url, name) {
        try {
            const response = await fetch(`${url}/health`, { 
                timeout: 5000 
            });
            
            if (response.ok) {
                const data = await response.json();
                return {
                    name,
                    status: 'online',
                    ...data
                };
            }
            
            return {
                name,
                status: 'offline',
                error: `HTTP ${response.status}`
            };
        } catch (error) {
            return {
                name,
                status: 'offline',
                error: error.message
            };
        }
    }

    /**
     * Start the service
     */
    async start() {
        try {
            // No need to initialize ExchangeService - it's initialized in constructor
            
            this.server = this.app.listen(this.config.port, () => {
                this.logger.info(`Strategy Runner Service started on port ${this.config.port}`);
            });
            
            // Graceful shutdown
            process.on('SIGTERM', () => this.stop());
            process.on('SIGINT', () => this.stop());
            
        } catch (error) {
            this.logger.error('Failed to start service', error);
            throw error;
        }
    }

    /**
     * Stop the service gracefully
     */
    async stop() {
        this.logger.info('Shutting down Strategy Runner Service...');
        
        try {
            // Stop all workers
            await this.workerManager.stopAllWorkers();
            
            // Close server
            if (this.server) {
                await new Promise((resolve) => {
                    this.server.close(resolve);
                });
            }
            
            this.logger.info('Service stopped successfully');
            process.exit(0);
        } catch (error) {
            this.logger.error('Error during shutdown', error);
            process.exit(1);
        }
    }
}