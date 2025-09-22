import WebSocket from 'ws';
import EventEmitter from 'events';
import { createLogger } from './logger.js';

/**
 * Unified WebSocket manager with automatic reconnection and heartbeat
 */
export class WebSocketManager extends EventEmitter {
    constructor(url, options = {}) {
        super();
        this.url = url;
        this.options = {
            reconnect: true,
            reconnectInterval: 5000,
            reconnectDecay: 1.5,
            reconnectAttempts: 5,
            maxReconnectInterval: 30000,
            timeout: 30000,
            pingInterval: 30000,
            pongTimeout: 10000,
            ...options
        };

        this.logger = createLogger(options.loggerName || 'websocket-manager');
        this.ws = null;
        this.wsConnected = false;
        this.reconnectAttempts = 0;
        this.reconnectTimer = null;
        this.pingTimer = null;
        this.pongTimer = null;
        this.forceClosed = false;
    }

    connect() {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            return Promise.resolve();
        }

        this.forceClosed = false;
        
        return new Promise((resolve, reject) => {
            try {
                this.ws = new WebSocket(this.url, this.options.wsOptions);
                
                const timeout = setTimeout(() => {
                    if (this.ws.readyState !== WebSocket.OPEN) {
                        this.ws.terminate();
                        reject(new Error('WebSocket connection timeout'));
                    }
                }, this.options.timeout);

                this.ws.once('open', () => {
                    clearTimeout(timeout);
                    this.wsConnected = true;
                    this.reconnectAttempts = 0;
                    this.logger.info('WebSocket connected', { url: this.url });
                    
                    this.startHeartbeat();
                    this.emit('open');
                    resolve();
                });

                this.ws.on('message', (data) => {
                    try {
                        const message = JSON.parse(data.toString());
                        this.emit('message', message);
                    } catch (error) {
                        this.logger.error('Failed to parse WebSocket message', { error: error.message });
                    }
                });

                this.ws.on('error', (error) => {
                    this.logger.error('WebSocket error', { error: error.message });
                    this.emit('error', error);
                });

                this.ws.on('close', (code, reason) => {
                    clearTimeout(timeout);
                    this.wsConnected = false;
                    this.stopHeartbeat();
                    
                    this.logger.warn('WebSocket closed', { code, reason: reason?.toString() });
                    this.emit('close', code, reason);

                    if (!this.forceClosed && this.options.reconnect && 
                        this.reconnectAttempts < this.options.reconnectAttempts) {
                        this.scheduleReconnect();
                    }
                });

                this.ws.on('pong', () => {
                    this.clearPongTimeout();
                });

            } catch (error) {
                reject(error);
            }
        });
    }

    disconnect() {
        this.forceClosed = true;
        this.stopHeartbeat();
        
        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }

        if (this.ws) {
            this.ws.removeAllListeners();
            if (this.ws.readyState === WebSocket.OPEN) {
                this.ws.close(1000, 'Normal closure');
            } else {
                this.ws.terminate();
            }
            this.ws = null;
        }

        this.wsConnected = false;
    }

    send(data) {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
            throw new Error('WebSocket is not connected');
        }

        const message = typeof data === 'string' ? data : JSON.stringify(data);
        this.ws.send(message);
    }

    scheduleReconnect() {
        if (this.reconnectTimer || this.forceClosed) {
            return;
        }

        const interval = Math.min(
            this.options.reconnectInterval * Math.pow(this.options.reconnectDecay, this.reconnectAttempts),
            this.options.maxReconnectInterval
        );

        this.reconnectAttempts++;
        
        this.logger.info(`Scheduling reconnect attempt ${this.reconnectAttempts}/${this.options.reconnectAttempts}`, {
            interval
        });

        this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null;
            this.connect().catch(error => {
                this.logger.error('Reconnection failed', { error: error.message });
            });
        }, interval);
    }

    startHeartbeat() {
        if (!this.options.pingInterval || this.options.pingInterval <= 0) {
            return;
        }

        this.stopHeartbeat();

        this.pingTimer = setInterval(() => {
            if (this.ws && this.ws.readyState === WebSocket.OPEN) {
                this.ws.ping();
                this.setPongTimeout();
            }
        }, this.options.pingInterval);
    }

    stopHeartbeat() {
        if (this.pingTimer) {
            clearInterval(this.pingTimer);
            this.pingTimer = null;
        }
        this.clearPongTimeout();
    }

    setPongTimeout() {
        this.clearPongTimeout();
        
        this.pongTimer = setTimeout(() => {
            this.logger.warn('No pong received, terminating connection');
            if (this.ws) {
                this.ws.terminate();
            }
        }, this.options.pongTimeout);
    }

    clearPongTimeout() {
        if (this.pongTimer) {
            clearTimeout(this.pongTimer);
            this.pongTimer = null;
        }
    }

    isConnected() {
        return this.ws && this.ws.readyState === WebSocket.OPEN;
    }

    getReadyState() {
        return this.ws ? this.ws.readyState : WebSocket.CLOSED;
    }
}

/**
 * Factory function for creating WebSocket managers with common configurations
 */
export function createWebSocketManager(url, options = {}) {
    return new WebSocketManager(url, options);
}