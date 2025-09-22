import WebSocket from 'ws';
import { EventEmitter } from 'events';
import { createLogger } from '../utils/logger.js';

/**
 * Monitoring Service - Handles WebSocket connections and price monitoring
 * Based on Lighter WebSocket API: https://apibetadocs.lighter.xyz/docs/websocket-reference
 */
export class MonitoringService extends EventEmitter {
    constructor(config = {}) {
        super();
        
        this.config = {
            wsUrl: config.wsUrl || 'wss://mainnet.zklighter.elliot.ai/stream',
            reconnectInterval: config.reconnectInterval || 5000,
            heartbeatInterval: config.heartbeatInterval || 30000,
            priceCheckInterval: config.priceCheckInterval || 1000, // 1 second price checks
            outOfRangeThreshold: config.outOfRangeThreshold || 30000, // 30 seconds
            ...config
        };
        
        this.logger = createLogger('monitoring-service');
        this.ws = null;
        this.isConnected = false;
        this.reconnectAttempts = 0;
        this.maxReconnectAttempts = 10;
        
        // Price monitoring state
        this.subscribedInstruments = new Map(); // instrument -> { ranges, callbacks }
        this.priceData = new Map(); // instrument -> { price, timestamp }
        this.outOfRangeTimers = new Map(); // strategyId -> { timer, startTime }
        
        // Health check
        this.lastHeartbeat = null;
        this.heartbeatTimer = null;
        
        this.setupHealthCheck();
    }

    /**
     * Start the monitoring service
     */
    async start() {
        this.logger.info('Starting Starting Monitoring Service');
        await this.connect();
        this.startHeartbeat();
        this.emit('service:started');
    }

    /**
     * Stop the monitoring service
     */
    async stop() {
        this.logger.info('Stopping Stopping Monitoring Service');
        
        // Clear all timers
        this.outOfRangeTimers.forEach(({ timer }) => clearTimeout(timer));
        this.outOfRangeTimers.clear();
        
        if (this.heartbeatTimer) {
            clearInterval(this.heartbeatTimer);
        }
        
        if (this.ws) {
            this.ws.close();
        }
        
        this.emit('service:stopped');
    }

    /**
     * Connect to Lighter WebSocket
     */
    async connect() {
        try {
            this.logger.info(` Connecting to WebSocket: ${this.config.wsUrl}`);
            
            this.ws = new WebSocket(this.config.wsUrl);
            
            this.ws.on('open', () => {
                this.logger.info(' WebSocket connected');
                this.isConnected = true;
                this.reconnectAttempts = 0;
                this.emit('connection:established');
                
                // Subscribe to existing instruments
                this.resubscribeAll();
            });
            
            this.ws.on('message', (data) => {
                this.handleMessage(data);
            });
            
            this.ws.on('error', (error) => {
                this.logger.error('Error: WebSocket error:', error);
                this.emit('connection:error', error);
            });
            
            this.ws.on('close', () => {
                this.logger.warn(' WebSocket disconnected');
                this.isConnected = false;
                this.emit('connection:lost');
                this.scheduleReconnect();
            });
            
        } catch (error) {
            this.logger.error('Error: Failed to connect WebSocket:', error);
            this.scheduleReconnect();
        }
    }

    /**
     * Handle incoming WebSocket messages
     */
    handleMessage(data) {
        try {
            const message = JSON.parse(data.toString());
            
            switch (message.type) {
                case 'ticker':
                    this.handleTickerUpdate(message);
                    break;
                case 'orderbook':
                    this.handleOrderbookUpdate(message);
                    break;
                case 'pong':
                    this.handlePong(message);
                    break;
                default:
                    this.logger.debug(' Unknown message type:', message.type);
            }
        } catch (error) {
            this.logger.error('Error: Error parsing WebSocket message:', error);
        }
    }

    /**
     * Handle ticker price updates
     */
    handleTickerUpdate(message) {
        const { instrument, price, timestamp } = message.data;
        
        // Update price data
        this.priceData.set(instrument, {
            price: parseFloat(price),
            timestamp: timestamp || Date.now()
        });
        
        this.logger.debug(`Stats: Price update: ${instrument} = $${price}`);
        
        // Check all strategies monitoring this instrument
        if (this.subscribedInstruments.has(instrument)) {
            const { ranges, callbacks } = this.subscribedInstruments.get(instrument);
            
            ranges.forEach((rangeData, strategyId) => {
                this.checkPriceRange(strategyId, instrument, parseFloat(price), rangeData);
            });
        }
        
        this.emit('price:update', { instrument, price: parseFloat(price), timestamp });
    }

    /**
     * Check if price is outside strategy range and handle timing
     */
    checkPriceRange(strategyId, instrument, currentPrice, rangeData) {
        const { rangeLower, rangeUpper, callback } = rangeData;
        const isOutOfRange = currentPrice <= rangeLower || currentPrice >= rangeUpper;
        
        if (isOutOfRange) {
            // Start timer if not already running
            if (!this.outOfRangeTimers.has(strategyId)) {
                this.logger.info(` Price out of range for ${strategyId}, starting 30s timer`, {
                    instrument,
                    currentPrice,
                    rangeLower,
                    rangeUpper
                });
                
                const timer = setTimeout(() => {
                    this.logger.info(`Warning: 30s threshold reached for ${strategyId}, triggering rebalance`);
                    
                    // Remove timer
                    this.outOfRangeTimers.delete(strategyId);
                    
                    // Trigger rebalance callback
                    if (callback) {
                        callback({
                            strategyId,
                            instrument,
                            currentPrice,
                            rangeLower,
                            rangeUpper,
                            reason: 'price_out_of_range_30s'
                        });
                    }
                    
                    this.emit('rebalance:triggered', {
                        strategyId,
                        instrument,
                        currentPrice,
                        rangeLower,
                        rangeUpper
                    });
                    
                }, this.config.outOfRangeThreshold);
                
                this.outOfRangeTimers.set(strategyId, {
                    timer,
                    startTime: Date.now(),
                    instrument,
                    currentPrice
                });
            }
        } else {
            // Price back in range, cancel timer if running
            if (this.outOfRangeTimers.has(strategyId)) {
                const { timer, startTime } = this.outOfRangeTimers.get(strategyId);
                clearTimeout(timer);
                this.outOfRangeTimers.delete(strategyId);
                
                const duration = Date.now() - startTime;
                this.logger.info(` Price back in range for ${strategyId}, cancelled timer (was out for ${duration}ms)`);
                
                this.emit('range:restored', {
                    strategyId,
                    instrument,
                    currentPrice,
                    outOfRangeDuration: duration
                });
            }
        }
    }

    /**
     * Subscribe to price monitoring for a strategy
     */
    subscribeStrategy(strategyId, instrument, rangeLower, rangeUpper, callback) {
        this.logger.info(`Received Subscribing strategy ${strategyId} to ${instrument}`, {
            rangeLower,
            rangeUpper
        });
        
        // Initialize instrument tracking if needed
        if (!this.subscribedInstruments.has(instrument)) {
            this.subscribedInstruments.set(instrument, {
                ranges: new Map(),
                callbacks: new Map()
            });
            
            // Subscribe to WebSocket feed for this instrument
            this.subscribeInstrument(instrument);
        }
        
        // Add strategy range monitoring
        const instrumentData = this.subscribedInstruments.get(instrument);
        instrumentData.ranges.set(strategyId, {
            rangeLower,
            rangeUpper,
            callback
        });
        
        this.emit('strategy:subscribed', { strategyId, instrument, rangeLower, rangeUpper });
    }

    /**
     * Unsubscribe strategy from monitoring
     */
    unsubscribeStrategy(strategyId, instrument) {
        this.logger.info(`Received Unsubscribing strategy ${strategyId} from ${instrument}`);
        
        // Cancel any running timers
        if (this.outOfRangeTimers.has(strategyId)) {
            const { timer } = this.outOfRangeTimers.get(strategyId);
            clearTimeout(timer);
            this.outOfRangeTimers.delete(strategyId);
        }
        
        // Remove from instrument tracking
        if (this.subscribedInstruments.has(instrument)) {
            const instrumentData = this.subscribedInstruments.get(instrument);
            instrumentData.ranges.delete(strategyId);
            
            // If no more strategies monitoring this instrument, unsubscribe
            if (instrumentData.ranges.size === 0) {
                this.unsubscribeInstrument(instrument);
                this.subscribedInstruments.delete(instrument);
            }
        }
        
        this.emit('strategy:unsubscribed', { strategyId, instrument });
    }

    /**
     * Update strategy range
     */
    updateStrategyRange(strategyId, instrument, rangeLower, rangeUpper) {
        this.logger.info(`Config Updating range for strategy ${strategyId}`, {
            instrument,
            rangeLower,
            rangeUpper
        });
        
        if (this.subscribedInstruments.has(instrument)) {
            const instrumentData = this.subscribedInstruments.get(instrument);
            if (instrumentData.ranges.has(strategyId)) {
                const existingData = instrumentData.ranges.get(strategyId);
                instrumentData.ranges.set(strategyId, {
                    ...existingData,
                    rangeLower,
                    rangeUpper
                });
                
                // Cancel existing timer since range changed
                if (this.outOfRangeTimers.has(strategyId)) {
                    const { timer } = this.outOfRangeTimers.get(strategyId);
                    clearTimeout(timer);
                    this.outOfRangeTimers.delete(strategyId);
                }
                
                this.emit('strategy:range_updated', { strategyId, instrument, rangeLower, rangeUpper });
            }
        }
    }

    /**
     * Subscribe to WebSocket feed for specific instrument
     */
    subscribeInstrument(instrument) {
        if (this.isConnected && this.ws) {
            const subscribeMessage = {
                type: 'subscribe',
                channel: 'ticker',
                instrument: instrument
            };
            
            this.ws.send(JSON.stringify(subscribeMessage));
            this.logger.info(`Received Subscribed to ticker feed: ${instrument}`);
        }
    }

    /**
     * Unsubscribe from WebSocket feed for specific instrument
     */
    unsubscribeInstrument(instrument) {
        if (this.isConnected && this.ws) {
            const unsubscribeMessage = {
                type: 'unsubscribe',
                channel: 'ticker',
                instrument: instrument
            };
            
            this.ws.send(JSON.stringify(unsubscribeMessage));
            this.logger.info(`Received Unsubscribed from ticker feed: ${instrument}`);
        }
    }

    /**
     * Resubscribe to all instruments after reconnection
     */
    resubscribeAll() {
        this.subscribedInstruments.forEach((data, instrument) => {
            this.subscribeInstrument(instrument);
        });
    }

    /**
     * Setup health check and heartbeat
     */
    setupHealthCheck() {
        this.on('connection:lost', () => {
            this.emit('health:degraded', { reason: 'connection_lost' });
        });
        
        this.on('connection:established', () => {
            this.emit('health:recovered', { reason: 'connection_restored' });
        });
    }

    /**
     * Start heartbeat to keep connection alive
     */
    startHeartbeat() {
        this.heartbeatTimer = setInterval(() => {
            if (this.isConnected && this.ws) {
                this.ws.send(JSON.stringify({ type: 'ping' }));
                this.lastHeartbeat = Date.now();
            }
        }, this.config.heartbeatInterval);
    }

    /**
     * Handle pong response
     */
    handlePong(message) {
        this.lastHeartbeat = Date.now();
        this.logger.debug(' Heartbeat received');
    }

    /**
     * Schedule reconnection
     */
    scheduleReconnect() {
        if (this.reconnectAttempts >= this.maxReconnectAttempts) {
            this.logger.error('Error: Max reconnection attempts reached');
            this.emit('connection:failed');
            return;
        }
        
        this.reconnectAttempts++;
        const delay = Math.min(this.config.reconnectInterval * this.reconnectAttempts, 30000);
        
        this.logger.info(`Retry Scheduling reconnect attempt ${this.reconnectAttempts} in ${delay}ms`);
        
        setTimeout(() => {
            this.connect();
        }, delay);
    }

    /**
     * Get current price for instrument
     */
    getCurrentPrice(instrument) {
        const data = this.priceData.get(instrument);
        return data ? data.price : null;
    }

    /**
     * Get service health status
     */
    getHealthStatus() {
        return {
            isConnected: this.isConnected,
            lastHeartbeat: this.lastHeartbeat,
            reconnectAttempts: this.reconnectAttempts,
            subscribedInstruments: Array.from(this.subscribedInstruments.keys()),
            activeTimers: this.outOfRangeTimers.size,
            wsReadyState: this.ws ? this.ws.readyState : null
        };
    }

    /**
     * Handle orderbook updates (optional)
     */
    handleOrderbookUpdate(message) {
        // Implementation for orderbook updates if needed
        this.emit('orderbook:update', message.data);
    }
}

export default MonitoringService;