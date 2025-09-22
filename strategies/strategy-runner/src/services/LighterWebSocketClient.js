import WebSocket from 'ws';
import logger from '../utils/logger.js';

/**
 * Lighter WebSocket Client for price feed monitoring
 * Based on https://apibetadocs.lighter.xyz/docs/websocket-reference
 */
export class LighterWebSocketClient {
  constructor() {
    this.wsUrl = process.env.LIGHTER_WS_URL || 'wss://mainnet.zklighter.elliot.ai/stream';
    this.ws = null;
    this.reconnectAttempts = 0;
    this.maxReconnectAttempts = 5;
    this.reconnectInterval = 5000; // 5 seconds
    this.subscriptions = new Map(); // symbol -> callback functions
    this.priceData = new Map(); // symbol -> latest price data
    this.isConnected = false;
    this.heartbeatInterval = null;
    
    logger.info(`Lighter WebSocket URL: ${this.wsUrl}`);
  }

  /**
   * Connect to Lighter WebSocket
   * @returns {Promise<void>}
   */
  async connect() {
    return new Promise((resolve, reject) => {
      try {
        logger.info('Connecting to Lighter WebSocket...');
        
        this.ws = new WebSocket(this.wsUrl);
        
        this.ws.on('open', () => {
          logger.info(' Lighter WebSocket connected');
          this.isConnected = true;
          this.reconnectAttempts = 0;
          this.startHeartbeat();
          resolve();
        });
        
        this.ws.on('message', (data) => {
          this.handleMessage(data);
        });
        
        this.ws.on('error', (error) => {
          logger.error('Lighter WebSocket error:', error);
          this.isConnected = false;
          if (this.reconnectAttempts === 0) {
            reject(error);
          }
        });
        
        this.ws.on('close', (code, reason) => {
          logger.warn(`Lighter WebSocket closed: ${code} ${reason}`);
          this.isConnected = false;
          this.stopHeartbeat();
          this.handleReconnect();
        });
        
        // Handle WebSocket pong frames
        this.ws.on('pong', () => {
          // Pong received, connection is alive
          logger.debug('WebSocket pong received');
        });
        
        // Timeout for initial connection
        setTimeout(() => {
          if (!this.isConnected) {
            reject(new Error('WebSocket connection timeout'));
          }
        }, 10000);
        
      } catch (error) {
        logger.error('Failed to create WebSocket connection:', error);
        reject(error);
      }
    });
  }

  /**
   * Handle incoming WebSocket messages
   * @param {Buffer} data 
   */
  handleMessage(data) {
    try {
      const message = JSON.parse(data.toString());
      
      // Handle different message types
      switch (message.type) {
        case 'connected':
          logger.info(' Lighter WebSocket session established:', message.session_id);
          break;
        case 'subscribed/market_stats':
          logger.info(' Subscribed to market stats:', message.channel);
          this.handleMarketStatsUpdate(message);
          break;
        case 'update/market_stats':
          this.handleMarketStatsUpdate(message);
          break;
        case 'orderbook':
          this.handleOrderbookUpdate(message);
          break;
        case 'trade':
          this.handleTradeUpdate(message);
          break;
        case 'ticker':
          this.handleTickerUpdate(message);
          break;
        case 'pong':
          // Heartbeat response - no action needed
          break;
        default:
          logger.debug('Unknown message type:', message);
      }
    } catch (error) {
      logger.error('Failed to parse WebSocket message:', error, data.toString());
    }
  }

  /**
   * Handle orderbook updates
   * @param {object} message 
   */
  handleOrderbookUpdate(message) {
    const { symbol, data } = message;
    
    if (data && data.bids && data.asks && data.bids.length > 0 && data.asks.length > 0) {
      const bestBid = parseFloat(data.bids[0].price);
      const bestAsk = parseFloat(data.asks[0].price);
      const midPrice = (bestBid + bestAsk) / 2;
      
      this.updatePriceData(symbol, {
        type: 'orderbook',
        price: midPrice,
        bid: bestBid,
        ask: bestAsk,
        timestamp: Date.now()
      });
    }
  }

  /**
   * Handle trade updates
   * @param {object} message 
   */
  handleTradeUpdate(message) {
    const { symbol, data } = message;
    
    if (data && data.price) {
      this.updatePriceData(symbol, {
        type: 'trade',
        price: parseFloat(data.price),
        size: parseFloat(data.size),
        side: data.side,
        timestamp: Date.now()
      });
    }
  }

  /**
   * Handle ticker updates
   * @param {object} message 
   */
  handleTickerUpdate(message) {
    const { symbol, data } = message;
    
    if (data && data.last_price) {
      this.updatePriceData(symbol, {
        type: 'ticker',
        price: parseFloat(data.last_price),
        change24h: parseFloat(data.price_change_24h),
        volume24h: parseFloat(data.volume_24h),
        timestamp: Date.now()
      });
    }
  }

  /**
   * Handle market stats updates (the actual price feed from Lighter)
   * @param {object} message 
   */
  handleMarketStatsUpdate(message) {
    const { channel, market_stats } = message;
    
    if (market_stats && market_stats.last_trade_price) {
      // Extract symbol from market_id (2 = SOL)
      const symbol = this.getSymbolFromMarketId(market_stats.market_id);
      
      this.updatePriceData(symbol, {
        type: 'market_stats',
        price: parseFloat(market_stats.last_trade_price),
        markPrice: parseFloat(market_stats.mark_price),
        indexPrice: parseFloat(market_stats.index_price),
        openInterest: parseFloat(market_stats.open_interest),
        fundingRate: parseFloat(market_stats.current_funding_rate),
        volume24h: parseFloat(market_stats.daily_quote_token_volume),
        priceChange24h: parseFloat(market_stats.daily_price_change),
        priceHigh24h: parseFloat(market_stats.daily_price_high),
        priceLow24h: parseFloat(market_stats.daily_price_low),
        timestamp: Date.now()
      });
      
      logger.debug(`Stats: SOL Price Update: $${market_stats.last_trade_price} (Mark: $${market_stats.mark_price})`);
    }
  }

  /**
   * Update price data and notify subscribers
   * @param {string} symbol 
   * @param {object} priceData 
   */
  updatePriceData(symbol, priceData) {
    this.priceData.set(symbol, priceData);
    
    // Notify subscribers
    const callbacks = this.subscriptions.get(symbol);
    if (callbacks) {
      callbacks.forEach(callback => {
        try {
          callback(symbol, priceData);
        } catch (error) {
          logger.error(`Error in price callback for ${symbol}:`, error);
        }
      });
    }
  }

  /**
   * Subscribe to price feeds for an instrument
   * @param {string} symbol - Instrument symbol (e.g., 'SOL')
   * @param {function} callback - Function to call on price updates
   */
  subscribeToPriceFeed(symbol, callback) {
    logger.info(`Subscribing to price feed for ${symbol}`);
    
    // Add callback to subscriptions
    if (!this.subscriptions.has(symbol)) {
      this.subscriptions.set(symbol, []);
    }
    this.subscriptions.get(symbol).push(callback);
    
    // Send subscription message
    if (this.isConnected) {
      this.sendSubscription(symbol);
    }
  }

  /**
   * Unsubscribe from price feeds for an instrument
   * @param {string} symbol 
   * @param {function} callback 
   */
  unsubscribeFromPriceFeed(symbol, callback) {
    logger.info(`Unsubscribing from price feed for ${symbol}`);
    
    const callbacks = this.subscriptions.get(symbol);
    if (callbacks) {
      const index = callbacks.indexOf(callback);
      if (index > -1) {
        callbacks.splice(index, 1);
      }
      
      // If no more callbacks, unsubscribe from the symbol
      if (callbacks.length === 0) {
        this.subscriptions.delete(symbol);
        this.sendUnsubscription(symbol);
      }
    }
  }

  /**
   * Send subscription message to WebSocket
   * @param {string} symbol 
   */
  sendSubscription(symbol) {
    if (!this.isConnected) {
      logger.warn(`Cannot subscribe to ${symbol} - WebSocket not connected`);
      return;
    }
    
    // Get market ID for the symbol
    const marketId = this.getMarketIdForSymbol(symbol);
    
    const subscriptionMessage = {
      type: 'subscribe',
      channel: `market_stats/${marketId}`
    };
    
    try {
      this.ws.send(JSON.stringify(subscriptionMessage));
      logger.debug(`Sent subscription for ${symbol} (market ${marketId}):`, subscriptionMessage);
    } catch (error) {
      logger.error(`Failed to send subscription for ${symbol}:`, error);
    }
  }

  /**
   * Get market ID for a symbol
   * @param {string} symbol 
   * @returns {number}
   */
  getMarketIdForSymbol(symbol) {
    // Map based on the fallback instruments in LighterClient
    const marketMap = {
      'ETH': 0,
      'BTC': 1,
      'SOL': 2,
      'DOGE': 3,
      '1000PEPE': 4,
      'WIF': 5,
      'WLD': 6,
      'XRP': 7,
      'LINK': 8,
      'AVAX': 9,
      'NEAR': 10,
      'DOT': 11,
      'TON': 12,
      'TAO': 13,
      'POL': 14,
      'TRUMP': 15,
      'SUI': 16,
      '1000SHIB': 17,
      '1000BONK': 18,
      '1000FLOKI': 19,
      'JUP': 26
    };
    
    return marketMap[symbol] || 2; // Default to SOL market (2)
  }

  /**
   * Get symbol from market ID (reverse lookup)
   * @param {number} marketId 
   * @returns {string}
   */
  getSymbolFromMarketId(marketId) {
    const reverseMap = {
      0: 'ETH',
      1: 'BTC',
      2: 'SOL',
      3: 'DOGE',
      4: '1000PEPE',
      5: 'WIF',
      6: 'WLD',
      7: 'XRP',
      8: 'LINK',
      9: 'AVAX',
      10: 'NEAR',
      11: 'DOT',
      12: 'TON',
      13: 'TAO',
      14: 'POL',
      15: 'TRUMP',
      16: 'SUI',
      17: '1000SHIB',
      18: '1000BONK',
      19: '1000FLOKI',
      26: 'JUP'
    };
    
    return reverseMap[marketId] || 'SOL'; // Default to SOL
  }

  /**
   * Send unsubscription message to WebSocket
   * @param {string} symbol 
   */
  sendUnsubscription(symbol) {
    if (!this.isConnected) {
      return;
    }
    
    const unsubscriptionMessages = [
      {
        method: 'unsubscribe',
        params: {
          channel: 'orderbook',
          symbol: symbol
        }
      },
      {
        method: 'unsubscribe',
        params: {
          channel: 'trades',
          symbol: symbol
        }
      },
      {
        method: 'unsubscribe',
        params: {
          channel: 'ticker',
          symbol: symbol
        }
      }
    ];
    
    unsubscriptionMessages.forEach(msg => {
      try {
        this.ws.send(JSON.stringify(msg));
        logger.debug(`Sent unsubscription for ${symbol}:`, msg.params.channel);
      } catch (error) {
        logger.error(`Failed to send unsubscription for ${symbol}:`, error);
      }
    });
  }

  /**
   * Get latest price for a symbol
   * @param {string} symbol 
   * @returns {object|null}
   */
  getLatestPrice(symbol) {
    return this.priceData.get(symbol) || null;
  }

  /**
   * Start heartbeat to keep connection alive
   */
  startHeartbeat() {
    this.heartbeatInterval = setInterval(() => {
      if (this.isConnected && this.ws && this.ws.readyState === WebSocket.OPEN) {
        try {
          // Send proper WebSocket ping frame
          this.ws.ping();
          
          // Also send application-level ping for compatibility
          this.ws.send(JSON.stringify({ method: 'ping' }));
        } catch (error) {
          logger.error('Failed to send heartbeat:', error);
        }
      }
    }, 30000); // Send ping every 30 seconds
  }

  /**
   * Stop heartbeat
   */
  stopHeartbeat() {
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }
  }

  /**
   * Handle WebSocket reconnection
   */
  async handleReconnect() {
    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      logger.error('Max reconnection attempts reached. Giving up.');
      return;
    }
    
    this.reconnectAttempts++;
    logger.info(`Attempting to reconnect (${this.reconnectAttempts}/${this.maxReconnectAttempts})...`);
    
    setTimeout(async () => {
      try {
        await this.connect();
        
        // Re-subscribe to all symbols
        for (const symbol of this.subscriptions.keys()) {
          this.sendSubscription(symbol);
        }
        
      } catch (error) {
        logger.error('Reconnection failed:', error);
        this.handleReconnect();
      }
    }, this.reconnectInterval);
  }

  /**
   * Close WebSocket connection
   */
  disconnect() {
    logger.info('Disconnecting from Lighter WebSocket...');
    this.stopHeartbeat();
    
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    
    this.isConnected = false;
    this.subscriptions.clear();
    this.priceData.clear();
  }

  /**
   * Check if WebSocket is connected
   * @returns {boolean}
   */
  isConnectedToWebSocket() {
    return this.isConnected;
  }
}

export default LighterWebSocketClient;