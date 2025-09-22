import crypto from 'crypto';
import { EventEmitter } from 'events';
import fetch from 'node-fetch';
import logger from '../utils/logger.js';
import { createPythonServiceClient } from '../utils/ApiClient.js';
import { WebSocketManager } from '../utils/WebSocketManager.js';
import { getConfig } from '../utils/ConfigManager.js';
import { safeParseFloat, validateRequired } from '../utils/validation.js';
import { retry } from '../utils/RetryManager.js';

/**
 * Lighter Exchange API Client with WebSocket Price Feed
 * Based on https://apibetadocs.lighter.xyz/docs/private-beta
 */
class LighterClient extends EventEmitter {
  constructor() {
    super();
    
    const config = getConfig();
    this.apiUrl = config.lighter.apiUrl;
    this.wsUrl = config.lighter.wsUrl;
    this.apiKey = config.lighter.apiKey;
    this.privateKey = config.lighter.privateKey;
    
    // Python service client for authenticated operations
    this.pythonService = createPythonServiceClient(config.lighter.serviceUrl);
    
    // Default slippage tolerance in percentage (0.25% = 25 basis points)
    this.defaultSlippageTolerance = 0.25;
    
    // WebSocket manager for price feeds
    this.wsManager = null;
    
    // Price cache and subscriptions
    this.priceCache = new Map(); // symbol -> latest price data
    this.marketIndexCache = new Map(); // symbol -> market index
    this.subscriptions = new Set(); // Set of subscribed market indices
    
    // Heartbeat is now handled by WebSocketManager
    
    if (!this.apiKey || !this.privateKey) {
      logger.warn('Lighter API credentials not configured. Some features may not work.');
    }
    
    logger.info(`Lighter API URL: ${this.apiUrl}`);
    logger.info(`Lighter WebSocket URL: ${this.wsUrl}`);
    
    // Initialize WebSocket connection with a small delay to ensure all properties are set
    setTimeout(() => {
      this.initializeWebSocket();
    }, 100);
  }

  /**
   * Initialize WebSocket connection for price feeds
   */
  initializeWebSocket() {
    try {
      logger.info('Initializing Lighter WebSocket connection...');
      
      this.wsManager = new WebSocketManager(this.wsUrl, {
        loggerName: 'lighter-websocket',
        reconnectAttempts: 5,
        reconnectInterval: 1000,
        pingInterval: 30000,
        pongTimeout: 10000
      });
      
      this.wsManager.on('open', () => {
        logger.info(' Lighter WebSocket connected successfully');
        this.emit('ws:connected');
        
        logger.info(`Stats: WebSocket ready. Cached subscriptions: ${this.subscriptions.size}`);
        
        // Resubscribe to existing subscriptions if any
        this.resubscribeAll();
      });
      
      this.wsManager.on('message', (message) => {
        this.handleWebSocketMessage(message);
      });
      
      this.wsManager.on('close', (code, reason) => {
        logger.warn(`Lighter WebSocket closed: ${code} ${reason}`);
        this.emit('ws:disconnected', { code, reason });
      });
      
      this.wsManager.on('error', (error) => {
        logger.error('Lighter WebSocket error:', error);
        this.emit('ws:error', error);
      });
      
      // Connect
      this.wsManager.connect().catch(error => {
        logger.error('Failed to connect WebSocket:', error);
      });
      
    } catch (error) {
      logger.error('Failed to initialize WebSocket:', error);
    }
  }

  get wsConnected() {
    return this.wsManager && this.wsManager.isConnected();
  }

  /**
   * Wait for WebSocket to be ready
   * @param {number} timeout - Timeout in milliseconds
   * @returns {Promise<void>}
   */
  async waitForWebSocketReady(timeout = 10000) {
    const startTime = Date.now();
    
    while (!this.wsManager || !this.wsConnected) {
      if (Date.now() - startTime > timeout) {
        throw new Error('Timeout waiting for WebSocket to be ready');
      }
      
      logger.info('Waiting for WebSocket to be ready...');
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    
    logger.info('WebSocket is ready');
  }

  // WebSocket reconnection is now handled by WebSocketManager

  /**
   * Handle incoming WebSocket messages
   * @param {object} message
   */
  handleWebSocketMessage(message) {
    try {
      // Handle connection confirmation
      if (message.type === 'connected') {
        logger.info(' WebSocket connection confirmed');
        return;
      }
      
      // Handle order book updates - format: { "channel": "order_book:2", "order_book": {...} }
      if (message.channel && message.channel.startsWith('order_book:') && message.order_book) {
        const channelParts = message.channel.split(':');
        const marketIndex = parseInt(channelParts[1]);
        const symbol = this.getSymbolFromMarketIndex(marketIndex);
        
        if (symbol && message.order_book) {
          const orderBook = message.order_book;
          const bids = orderBook.bids || [];
          const asks = orderBook.asks || [];
          
          if (bids.length > 0 && asks.length > 0) {
            // Bids and asks are in format: { "price": "180.296", "size": "1.109" }
            const bestBid = safeParseFloat(bids[0].price, 0, 'bestBid');
            const bestAsk = safeParseFloat(asks[0].price, 0, 'bestAsk');
            const midPrice = (bestBid + bestAsk) / 2;
            
            const priceData = {
              symbol,
              marketIndex,
              bestBid,
              bestAsk,
              midPrice,
              timestamp: Date.now(),
              lastUpdate: new Date().toISOString()
            };
            
            this.priceCache.set(symbol, priceData);
            
            // Only log first price update for each symbol
            if (!this.hasLoggedPrice || !this.hasLoggedPrice.has(symbol)) {
              if (!this.hasLoggedPrice) this.hasLoggedPrice = new Set();
              this.hasLoggedPrice.add(symbol);
              logger.info(`Trade: ${symbol} price feed active: $${midPrice.toFixed(4)}`);
            }
            
            // Emit price update event
            this.emit('price:update', priceData);
          }
        }
      } else if (message.type && message.type.includes('subscribed')) {
        logger.info(` Subscription confirmed`);
      } else if (message.type === 'error') {
        logger.error('Error: WebSocket error:', message.message || 'Unknown error');
      }
    } catch (error) {
      logger.error('Error: Error handling WebSocket message:', error.message);
    }
  }

  /**
   * Get symbol from market index using cache
   * @param {number} marketIndex
   * @returns {string|null}
   */
  getSymbolFromMarketIndex(marketIndex) {
    for (const [symbol, index] of this.marketIndexCache.entries()) {
      if (index === marketIndex) {
        return symbol;
      }
    }
    return null;
  }

  /**
   * Subscribe to price feed for a specific instrument
   * @param {string} symbol - Instrument symbol (e.g., "SOL")
   * @returns {Promise<boolean>}
   */
  async subscribeToPriceFeed(symbol) {
    try {
      // Check if WebSocket manager is initialized
      if (!this.wsManager) {
        logger.warn(`WebSocket manager not initialized, cannot subscribe to ${symbol}`);
        throw new Error('WebSocket manager not initialized');
      }
      
      // Get market index for the symbol
      const marketIndex = await this.getMarketIndex(symbol);
      if (marketIndex === null) {
        throw new Error(`Market index not found for symbol: ${symbol}`);
      }
      
      // Cache the mapping
      this.marketIndexCache.set(symbol, marketIndex);
      
      if (!this.wsConnected) {
        logger.warn(`WebSocket not connected, queueing subscription for ${symbol}`);
        this.subscriptions.add(marketIndex);
        return false;
      }
      
      const subscribeMessage = {
        type: 'subscribe',
        channel: `order_book/${marketIndex}`
      };
      
      logger.info(`Received Subscribing to ${symbol} price feed`);
      this.wsManager.send(subscribeMessage);
      this.subscriptions.add(marketIndex);
      
      return true;
      
    } catch (error) {
      logger.error(`Failed to subscribe to price feed for ${symbol}:`, error.message);
      throw error;
    }
  }

  /**
   * Unsubscribe from price feed for a specific instrument
   * @param {string} symbol - Instrument symbol
   * @returns {Promise<boolean>}
   */
  async unsubscribeFromPriceFeed(symbol) {
    try {
      const marketIndex = this.marketIndexCache.get(symbol);
      if (marketIndex === undefined) {
        logger.warn(`No market index found for symbol: ${symbol}`);
        return false;
      }
      
      if (!this.wsConnected) {
        logger.warn(`WebSocket not connected, removing subscription for ${symbol}`);
        this.subscriptions.delete(marketIndex);
        return false;
      }
      
      const unsubscribeMessage = {
        type: 'unsubscribe',
        channel: `order_book/${marketIndex}`
      };
      
      logger.info(`Received Unsubscribing from price feed: ${symbol} (market ${marketIndex})`);
      this.wsManager.send(unsubscribeMessage);
      
      this.subscriptions.delete(marketIndex);
      this.priceCache.delete(symbol);
      
      return true;
      
    } catch (error) {
      logger.error(`Failed to unsubscribe from price feed for ${symbol}:`, error);
      throw error;
    }
  }

  /**
   * Resubscribe to all existing subscriptions (used after reconnection)
   */
  resubscribeAll() {
    if (!this.wsConnected || this.subscriptions.size === 0) {
      return;
    }
    
    logger.info(`Resubscribing to ${this.subscriptions.size} price feeds...`);
    
    for (const marketIndex of this.subscriptions) {
      const subscribeMessage = {
        type: 'subscribe',
        channel: `order_book/${marketIndex}`
      };
      
      this.wsManager.send(subscribeMessage);
    }
  }

  /**
   * Get market index for a symbol from the orderBooks API
   * @param {string} symbol - Instrument symbol (e.g., "SOL")
   * @returns {Promise<number|null>}
   */
  async getMarketIndex(symbol) {
    try {
      // Check cache first
      if (this.marketIndexCache.has(symbol)) {
        return this.marketIndexCache.get(symbol);
      }
      
      logger.info(`Fetching market index for ${symbol} from orderBooks API`);
      
      const response = await fetch(`${this.apiUrl}/api/v1/orderBooks`, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json'
        }
      });
      
      if (!response.ok) {
        throw new Error(`orderBooks API returned ${response.status}`);
      }
      
      const data = await response.json();
      
      // Handle different response formats
      let markets = [];
      if (Array.isArray(data)) {
        markets = data;
      } else if (data.order_books && Array.isArray(data.order_books)) {
        markets = data.order_books;
      } else if (data.data && Array.isArray(data.data)) {
        markets = data.data;
      } else {
        logger.error('Unexpected orderBooks API response format');
        return null;
      }
      
      // Find the market for our symbol
      const market = markets.find(m => m.symbol === symbol);
      if (!market) {
        logger.warn(`Symbol ${symbol} not found in orderBooks`);
        logger.debug('Available symbols:', markets.map(m => m.symbol).join(', '));
        return null;
      }
      
      const marketIndex = market.market_id || market.id;
      if (marketIndex === undefined) {
        logger.warn(`Market index not found for symbol ${symbol}`);
        return null;
      }
      
      logger.info(` Found market index for ${symbol}: ${marketIndex}`);
      
      // Cache the mapping
      this.marketIndexCache.set(symbol, marketIndex);
      
      return marketIndex;
      
    } catch (error) {
      logger.error(`Failed to get market index for ${symbol}:`, error);
      return null;
    }
  }

  /**
   * Get cached price for a symbol
   * @param {string} symbol - Instrument symbol
   * @returns {object|null} Price data or null if not available
   */
  getCachedPrice(symbol) {
    return this.priceCache.get(symbol) || null;
  }

  /**
   * Get current price for an instrument from WebSocket feed
   * @param {string} symbol - Instrument symbol
   * @returns {Promise<number>} Current price
   */
  async getWebSocketPrice(symbol) {
    try {
      // Wait for WebSocket to be ready
      await this.waitForWebSocketReady();
      
      // Check if we already have cached price
      const cachedPrice = this.getCachedPrice(symbol);
      if (cachedPrice) {
        // Check if price is recent (within last 30 seconds)
        const age = Date.now() - cachedPrice.timestamp;
        if (age < 30000) {
          return cachedPrice.midPrice;
        }
      }
      
      // Subscribe to price feed if not already subscribed
      await this.subscribeToPriceFeed(symbol);
      
      // Wait for price update with timeout
      return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          reject(new Error(`Timeout waiting for price update for ${symbol}. Check if symbol exists and WebSocket is connected.`));
        }, 15000); // 15 second timeout for initial price
        
        const handlePriceUpdate = (priceData) => {
          if (priceData.symbol === symbol) {
            clearTimeout(timeout);
            this.off('price:update', handlePriceUpdate);
            resolve(priceData.midPrice);
          }
        };
        
        // Set up listener for new price updates
        this.on('price:update', handlePriceUpdate);
        
        // Check if we already have cached price while setting up listener
        const latestPrice = this.getCachedPrice(symbol);
        if (latestPrice) {
          const age = Date.now() - latestPrice.timestamp;
          if (age < 60000) { // Use cached price if less than 1 minute old
            clearTimeout(timeout);
            this.off('price:update', handlePriceUpdate);
            resolve(latestPrice.midPrice);
            return;
          }
        }
        
        // If WebSocket is not connected, try to initialize it
        if (!this.wsConnected) {
          logger.warn(`WebSocket not connected, attempting to reconnect...`);
          this.initializeWebSocket();
        }
      });
      
    } catch (error) {
      logger.error(`Failed to get WebSocket price for ${symbol}:`, error.message);
      throw error;
    }
  }

  /**
   * Clean up WebSocket connection
   */
  closeWebSocket() {
    if (this.ws) {
      logger.info('Closing Lighter WebSocket connection');
      this.wsConnected = false;
      this.stopHeartbeat();
      this.wsManager.disconnect();
      this.ws = null;
    }
  }

  /**
   * Sign a request payload with the private key
   * @param {string} payload - JSON string payload
   * @returns {string} Signature
   */
  signPayload(payload) {
    if (!this.privateKey) {
      throw new Error('Lighter private key not configured');
    }
    
    const sign = crypto.createSign('SHA256');
    sign.update(payload);
    sign.end();
    return sign.sign(this.privateKey, 'hex');
  }

  /**
   * Make an authenticated API request
   * @param {string} endpoint 
   * @param {object} options 
   * @returns {Promise<any>}
   */
  async makeRequest(endpoint, options = {}) {
    const url = `${this.apiUrl}${endpoint}`;
    const timestamp = Date.now();
    
    // Prepare headers
    const headers = {
      'Content-Type': 'application/json',
      ...options.headers
    };

    // Add API key if available
    if (this.apiKey) {
      headers['X-API-Key'] = this.apiKey;
      headers['X-Timestamp'] = timestamp.toString();
    }

    // Sign request if it has a body and private key is available
    if (options.body && this.privateKey) {
      try {
        const payload = JSON.stringify({
          ...JSON.parse(options.body),
          timestamp
        });
        headers['X-Signature'] = this.signPayload(payload);
        options.body = payload;
      } catch (error) {
        logger.warn('Failed to sign request payload:', error);
      }
    }

    try {
      logger.debug(`Lighter API request: ${options.method || 'GET'} ${url}`);
      
      const response = await fetch(url, {
        ...options,
        headers
      });

      const responseText = await response.text();
      let data;
      
      try {
        data = JSON.parse(responseText);
      } catch (e) {
        logger.error('Failed to parse Lighter API response:', responseText);
        throw new Error('Invalid JSON response from Lighter API');
      }

      if (!response.ok) {
        logger.error(`Lighter API error (${response.status}):`, data);
        throw new Error(data.message || data.error || `API error: ${response.status}`);
      }

      return data;
    } catch (error) {
      logger.error(`Lighter API request failed: ${endpoint}`, {
        error: error.message,
        url,
        method: options.method || 'GET'
      });
      throw error;
    }
  }

  /**
   * Get all available trading instruments from Lighter API
   * Based on https://mainnet.zklighter.elliot.ai/api/v1/orderBooks
   * @returns {Promise<Array>}
   */
  async getInstruments() {
    try {
      logger.info('Fetching instruments from Lighter API');
      
      // Try the public orderBooks endpoint first (no auth required)
      const response = await fetch(`${this.apiUrl}/api/v1/orderBooks`, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json'
        }
      });

      if (!response.ok) {
        throw new Error(`Lighter API returned ${response.status}. Check API connectivity.`);
      }

      const data = await response.json();
      logger.debug('Raw Lighter API response:', data);

      // Handle different response formats
      let markets = [];
      if (Array.isArray(data)) {
        markets = data;
      } else if (data.order_books && Array.isArray(data.order_books)) {
        markets = data.order_books;
      } else if (data.data && Array.isArray(data.data)) {
        markets = data.data;
      } else {
        throw new Error('Unexpected response format from Lighter API. Check API version compatibility.');
      }

      // Transform to our expected format with proper ID and name binding
      const instruments = markets
        .filter(market => market && market.symbol) // Filter out invalid entries
        .map(market => {
          const symbol = market.symbol;
          const marketId = market.market_id || market.id || 0;
          
          return {
            // Core identification
            symbol: symbol,
            displayName: `${symbol} Perpetual`,
            baseCurrency: symbol,
            quoteCurrency: 'USD',
            marketId: marketId,
            
            // Trading parameters
            minOrderSize: parseFloat(market.min_base_amount || market.minOrderSize || 0.01),
            sizeIncrement: parseFloat(market.size_increment || market.min_base_amount || 0.01),
            priceIncrement: parseFloat(market.price_increment) || Math.pow(10, -(market.supported_price_decimals || 2)),
            
            // Status and fees
            isActive: market.status === 'active' || market.is_active !== false,
            takerFee: parseFloat(market.taker_fee || 0),
            makerFee: parseFloat(market.maker_fee || 0),
            
            // Decimal precision
            supportedSizeDecimals: parseInt(market.supported_size_decimals || 2),
            supportedPriceDecimals: parseInt(market.supported_price_decimals || 2),
            
            // Additional metadata
            lastPrice: parseFloat(market.last_price || 0),
            volume24h: parseFloat(market.volume_24h || 0),
            
            // For frontend compatibility - ensure proper binding
            id: marketId,
            name: `${symbol} Perpetual`,
            market_id: marketId
          };
        });

      logger.info(`Successfully fetched ${instruments.length} instruments from Lighter API`, {
        symbols: instruments.map(i => i.symbol).slice(0, 10), // Log first 10 symbols
        totalCount: instruments.length
      });
      
      return instruments;
    } catch (error) {
      logger.error('Failed to fetch Lighter instruments:', error);
      throw new Error(`Failed to fetch real Lighter instruments: ${error.message}. Check API connectivity and credentials.`);
    }
  }

  /**
   * Get current price for an instrument from WebSocket feed
   * @param {string} symbol 
   * @returns {Promise<number>}
   */
  async getPrice(symbol) {
    try {
      logger.info(`Getting real-time price for ${symbol} from WebSocket feed`);
      return await this.getWebSocketPrice(symbol);
    } catch (error) {
      logger.error(`Failed to get WebSocket price for ${symbol}:`, error);
      throw new Error(`Failed to get real-time price for ${symbol}: ${error.message}. Check WebSocket connectivity.`);
    }
  }

  /**
   * Create a limit order (following Lighter Python SDK patterns)
   * Based on https://github.com/elliottech/lighter-python/blob/main/examples/create_cancel_order.py
   * @param {object} params
   * @param {string} params.symbol - Instrument symbol (e.g., "SOL")
   * @param {string} params.side - Order side ("buy" or "sell")
   * @param {number} params.size - Order size
   * @param {number} params.price - Limit price
   * @param {string} params.type - Order type ("limit", "market", "post_only")
   * @returns {Promise<object>}
   */
  async createLimitOrder({ symbol, side, size, price, type = 'limit' }) {
    try {
      logger.info('Creating limit order on Lighter', { symbol, side, size, price, type });

      // Try Python service for authenticated limit order
      const response = await fetch(`${this.pythonService.baseUrl}/limit-order`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          symbol: symbol,
          side: side,
          size: size,
          price: price,
          type: type,
          requireReal: true,
          forceAuthentication: true
        })
      });

      const data = await response.json();

      if (response.ok && data.success) {
        const order = data.order;
        
        // Reject if simulated
        if (order.isSimulated === true || order.status === 'simulated') {
          throw new Error('Python service returned simulated order despite requireReal=true - check authentication');
        }
        
        // Transform to our expected format
        const limitOrder = {
          orderId: order.orderId,
          symbol: order.symbol,
          marketId: order.marketId,
          side: side,
          size: order.size,
          price: order.price,
          type: type,
          status: order.status, // pending, filled, partially_filled, cancelled
          timestamp: new Date(order.timestamp),
          transaction: order.transaction,
          isSimulated: false,
          
          // Additional fields for tracking
          filledSize: order.filledSize || 0,
          remainingSize: order.remainingSize || order.size,
          avgExecutionPrice: order.avgExecutionPrice || 0,
          fees: order.fees || 0
        };

        logger.info(' REAL limit order created successfully via Python service', limitOrder);
        return limitOrder;
      } else {
        throw new Error(data.error || `Python service error: ${response.status}`);
      }
    } catch (error) {
      logger.error('Error: Real limit order failed:', error);
      throw error;
    }
  }

  /**
   * Cancel a limit order
   * @param {string} orderId - Order ID to cancel
   * @param {string} symbol - Instrument symbol
   * @returns {Promise<object>}
   */
  async cancelLimitOrder(orderId, symbol) {
    try {
      logger.info('Cancelling limit order on Lighter', { orderId, symbol });

      const response = await fetch(`${this.pythonService.baseUrl}/cancel-order`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          orderId: orderId,
          symbol: symbol,
          requireReal: true
        })
      });

      const data = await response.json();

      if (response.ok && data.success) {
        logger.info(' Limit order cancelled successfully', { orderId });
        return {
          orderId: orderId,
          status: 'cancelled',
          timestamp: new Date(),
          transaction: data.transaction
        };
      } else {
        throw new Error(data.error || `Failed to cancel order: ${response.status}`);
      }
    } catch (error) {
      logger.error('Error: Cancel limit order failed:', error);
      throw error;
    }
  }

  /**
   * Get order status and details
   * @param {string} orderId - Order ID
   * @param {string} symbol - Instrument symbol
   * @returns {Promise<object>}
   */
  async getOrderStatus(orderId, symbol) {
    try {
      const response = await fetch(`${this.pythonService.baseUrl}/order/${orderId}?symbol=${symbol}`, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json'
        }
      });

      const data = await response.json();

      if (response.ok && data.success) {
        return data.order;
      } else {
        throw new Error(data.error || 'Failed to get order status');
      }
    } catch (error) {
      logger.error('Failed to get order status:', error);
      throw error;
    }
  }

  /**
   * Open a REAL short position (no simulation fallback)
   * @param {object} params
   * @param {string} params.symbol - Instrument symbol (e.g., "SOL")
   * @param {number} params.size - Position size
   * @param {number} params.slippageTolerance - Slippage tolerance in percentage (default: 0.25%)
   * @returns {Promise<object>}
   */
  async openRealShortPosition({ symbol, marketId, size, slippageTolerance }) {
    try {
      logger.info('Opening REAL short position on Lighter with credentials', { 
        symbol, 
        marketId, 
        size, 
        slippageTolerance: slippageTolerance || this.defaultSlippageTolerance 
      });

      // Use marketId directly if provided, otherwise do symbol lookup
      let resolvedMarketId = marketId;
      if (!resolvedMarketId) {
        resolvedMarketId = await this.getMarketIndex(symbol);
        if (!resolvedMarketId) {
          throw new Error(`Market ${symbol} not found`);
        }
      }
      
      logger.info(`Using market ID ${resolvedMarketId} for symbol ${symbol}`);

      // Try Python service for authenticated trading - we know the keys exist
      const response = await fetch(`${this.pythonService.baseUrl}/order`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          symbol: symbol,
          marketId: resolvedMarketId, // Include resolved market ID
          size: size,
          side: 'sell',
          slippageTolerance: slippageTolerance || this.defaultSlippageTolerance, // Use provided or default slippage
          requireReal: true,  // Force real trading
          forceAuthentication: true  // Bypass simulation mode
        })
      });

      const data = await response.json();

      if (response.ok && data.success) {
        const order = data.order;
        
        // Reject if simulated
        if (order.isSimulated === true || order.status === 'simulated') {
          throw new Error('Python service returned simulated order despite requireReal=true - check authentication');
        }
        
        // Check for cancelled orders due to slippage
        if (order.status === 'cancelled' || order.status === 'canceled') {
          throw new Error(`Lighter order cancelled due to excessive slippage. Used slippage tolerance: ${slippageTolerance || this.defaultSlippageTolerance}%. Try increasing slippage tolerance or check market conditions.`);
        }
        
        // Transform to our expected format
        const position = {
          positionId: order.orderId,
          orderId: order.orderId,
          symbol: order.symbol,
          marketId: order.marketId,
          side: 'short',
          size: order.size,
          entryPrice: order.avgExecutionPrice,
          leverage: 10,
          status: order.status,
          timestamp: new Date(order.timestamp),
          notional: order.size * order.avgExecutionPrice,
          margin: (order.size * order.avgExecutionPrice) / 10,
          transaction: order.transaction,
          isSimulated: false
        };

        logger.info(' REAL short position opened successfully via Python service', position);
        return position;
      } else {
        throw new Error(data.error || `Python service error: ${response.status}`);
      }
    } catch (error) {
      logger.error('Error: Real short position failed:', error);
      throw error;
    }
  }

  /**
   * Open short positions for multiple instruments (for hedging Meteora position)
   * @param {Array<object>} instruments - Array of {symbol, size} objects
   * @returns {Promise<Array<object>>}
   */
  async openShortPositions(instruments) {
    try {
      logger.info('Opening multiple short positions for hedging', { instruments });
      
      const positions = [];
      
      for (const instrument of instruments) {
        const position = await this.openShortPosition(instrument);
        positions.push(position);
        
        // Small delay between orders to avoid rate limiting
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      
      logger.info(`Successfully opened ${positions.length} short positions`);
      return positions;
      
    } catch (error) {
      logger.error('Failed to open multiple short positions:', error);
      throw error;
    }
  }

  /**
   * Open a short position (market order) - REAL TRADING ONLY
   * @param {object} params
   * @param {string} params.symbol - Instrument symbol (e.g., "SOL")
   * @param {number} params.size - Position size
   * @returns {Promise<object>}
   */
  async openShortPosition({ symbol, size }) {
    try {
      logger.info('Opening short position on Lighter', { symbol, size });

      const response = await fetch(`${this.pythonService.baseUrl}/order`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          symbol: symbol,
          size: size,
          side: 'sell'
        })
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(`Lighter API failed: ${data.error || 'Unknown error'}`);
      }

      const order = data.order;
      
      // Reject simulated orders
      if (order.isSimulated === true || order.status === 'simulated') {
        throw new Error('Lighter service returned simulated order. Real trading required. Check API credentials.');
      }
      
      // Transform to our expected format
      const position = {
        positionId: order.orderId,
        orderId: order.orderId,
        symbol: order.symbol,
        marketId: order.marketId,
        side: 'short',
        size: order.size,
        entryPrice: order.avgExecutionPrice,
        leverage: 10,
        status: order.status,
        timestamp: new Date(order.timestamp),
        notional: order.size * order.avgExecutionPrice,
        margin: (order.size * order.avgExecutionPrice) / 10,
        transaction: order.transaction,
        isSimulated: false
      };

      logger.info('Short position opened successfully via Python service (REAL)', position);
      return position;

    } catch (error) {
      logger.error('Failed to open short position:', error);
      throw new Error(`Failed to open real short position: ${error.message}. Check Lighter API connectivity and credentials.`);
    }
  }

  /**
   * Close a position
   * @param {string} symbol 
   * @param {number} size 
   * @returns {Promise<object>}
   */
  async closePosition(symbol, size) {
    try {
      logger.info('Closing position on Lighter', { symbol, size });

      // Use Python service to close position
      const response = await fetch(`${this.pythonService.baseUrl}/close-position`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          symbol: symbol
        })
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.error || 'Failed to close position');
      }

      const order = data.order;
      
      // Return close result
      return {
        orderId: order.orderId,
        symbol: order.symbol,
        size: order.size,
        entryPrice: 0, // Would need to track from open position
        exitPrice: order.avgExecutionPrice,
        pnl: 0, // Would calculate from tracked positions
        pnlPercent: 0,
        status: order.status,
        timestamp: new Date(order.timestamp),
        transaction: order.transaction
      };

    } catch (error) {
      logger.error('Failed to close position:', error);
      
      // If Python service is not available, provide helpful error
      if (error.cause?.code === 'ECONNREFUSED') {
        throw new Error('Lighter Python service is not running. Please start it with: cd src/services/lighter-service && ./start.sh');
      }
      
      throw error;
    }
  }

  /**
   * Get position for a symbol
   * @param {string} symbol 
   * @returns {Promise<object|null>}
   */
  async getPosition(symbol) {
    try {
      // For now, return null since we don't have the positions endpoint working
      // In production, this would use the actual positions endpoint  
      logger.warn(`Mock null position returned for ${symbol}`);
      return null;
    } catch (error) {
      logger.error('Failed to get position:', error);
      return null;
    }
  }

  /**
   * Get all open positions (both real from Lighter API and locally tracked)
   * @returns {Promise<Array>}
   */
  async getAllPositions() {
    try {
      // Use Python service to get positions (now includes real positions from Lighter API)
      const response = await fetch(`${this.pythonService.baseUrl}/positions`);
      const data = await response.json();

      if (!response.ok || !data.success) {
        logger.warn('Failed to get positions from Python service, returning empty array');
        return [];
      }

      const positions = data.positions || [];
      
      // Log position sources for debugging
      if (data.meta) {
        logger.info(`Position summary: ${data.meta.total_count} total (${data.meta.real_positions} real, ${data.meta.local_positions} local)`);
      }

      return positions;
    } catch (error) {
      logger.error('Failed to get positions:', error);
      return [];
    }
  }

  /**
   * Get only real positions from Lighter API (for testing/debugging)
   * @returns {Promise<Array>}
   */
  async getRealPositions() {
    try {
      logger.info('Fetching ONLY real positions from Lighter API');
      
      const response = await fetch(`${this.pythonService.baseUrl}/real-positions`);
      const data = await response.json();

      if (!response.ok || !data.success) {
        logger.warn('Failed to get real positions from Python service');
        return [];
      }

      logger.info(`Retrieved ${data.count} real positions from Lighter API`);
      return data.positions || [];
    } catch (error) {
      logger.error('Failed to get real positions:', error);
      return [];
    }
  }

  // Heartbeat methods removed - now handled by WebSocketManager

}

export default LighterClient;