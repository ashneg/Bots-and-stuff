import _ from 'lodash';
import fetch from 'node-fetch';

/**
 * Service for fetching OHLCV price data from various sources
 */
class PriceDataService {
  constructor(exchange = null) {
    this.exchange = exchange;
    this.cache = new Map();
    this.cacheTimeout = 60000; // 1 minute cache
    this.marketCache = null;
    this.marketCacheTimestamp = 0;
    this.MARKET_CACHE_DURATION = 5 * 60 * 1000; // 5 minutes
  }

  async fetchOHLCV(pair, timeframe, limit = 100) {
    try {
      const cacheKey = `${pair}-${timeframe}-${limit}`;
      const cached = this.cache.get(cacheKey);
      
      if (cached && Date.now() - cached.timestamp < this.cacheTimeout) {
        return cached.data;
      }

      
      // Try zkLighter API first
      try {
        const ohlcv = await this.fetchFromZkLighter(pair, timeframe, limit);
        this.updateCache(cacheKey, ohlcv);
        return ohlcv;
      } catch (error) {
        // zkLighter API failed, trying exchange fallback
      }
      
      // Fallback to exchange if available
      if (this.exchange) {
        const ohlcv = await this.fetchFromExchange(pair, timeframe, limit);
        this.updateCache(cacheKey, ohlcv);
        return ohlcv;
      }

      throw new Error(`No data source available for ${pair}`);
    } catch (error) {
      console.error('Error fetching OHLCV data:', error);
      throw error;
    }
  }

  async fetchFromZkLighter(pair, timeframe, limit) {
    const marketId = await this.getMarketId(pair);
    if (!marketId) {
      throw new Error(`Market ID not found for pair ${pair}`);
    }

    const resolution = this.mapTimeframeToResolution(timeframe);
    const endTimestamp = Math.floor(Date.now() / 1000);
    const startTimestamp = endTimestamp - (this.getSecondsForTimeframe(timeframe) * limit);

    try {
      // Use direct API call instead of non-existent package
      const url = `https://mainnet.zklighter.elliot.ai/api/v1/candlesticks`;
      const params = new URLSearchParams({
        market_id: marketId,
        resolution: resolution,
        start_timestamp: startTimestamp.toString(),
        end_timestamp: endTimestamp.toString(),
        count_back: limit.toString()
      });

      const response = await fetch(`${url}?${params}`, {
        method: 'GET',
        headers: {
          'Accept': 'application/json',
          'Content-Type': 'application/json'
        }
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      const data = await response.json();
      
      if (!data || !data.candlesticks) {
        throw new Error('Invalid response from zkLighter API');
      }

      
      // Transform zkLighter response to standard OHLCV format
      const transformed = this.transformZkLighterData(data.candlesticks);
      
      
      return transformed;
    } catch (error) {
      console.error('zkLighter API error:', error);
      throw error;
    }
  }

  async fetchFromExchange(pair, timeframe, limit) {
    if (!this.exchange || !this.exchange.fetchOHLCV) {
      throw new Error('Exchange not configured or does not support OHLCV');
    }

    try {
      const ohlcv = await this.exchange.fetchOHLCV(pair, timeframe, undefined, limit);
      return this.transformExchangeData(ohlcv);
    } catch (error) {
      console.error('Exchange API error:', error);
      throw error;
    }
  }

  transformZkLighterData(candlesticks) {
    return candlesticks.map(candle => {
      // Handle both microsecond and millisecond timestamps
      let timestamp = parseInt(candle.timestamp);
      
      // If timestamp is in microseconds (more than 13 digits), convert to milliseconds
      if (timestamp > 9999999999999) {
        timestamp = Math.floor(timestamp / 1000);
      }
      
      // If timestamp is in seconds (less than 11 digits), convert to milliseconds
      if (timestamp < 10000000000) {
        timestamp = timestamp * 1000;
      }
      
      return {
        timestamp: timestamp,
        open: parseFloat(candle.open),
        high: parseFloat(candle.high),
        low: parseFloat(candle.low),
        close: parseFloat(candle.close),
        volume: parseFloat(candle.volume || 0)
      };
    }).sort((a, b) => a.timestamp - b.timestamp);
  }

  transformExchangeData(ohlcv) {
    return ohlcv.map(candle => ({
      timestamp: candle[0],
      open: candle[1],
      high: candle[2],
      low: candle[3],
      close: candle[4],
      volume: candle[5]
    }));
  }

  mapTimeframeToResolution(timeframe) {
    const mapping = {
      '1m': '1m',
      '5m': '5m',
      '15m': '15m',
      '30m': '30m',
      '1h': '1h',
      '4h': '4h',
      '1d': '1d',
      '1w': '1w'
    };
    
    return mapping[timeframe] || '4h';
  }

  getSecondsForTimeframe(timeframe) {
    const seconds = {
      '1m': 60,
      '5m': 300,
      '15m': 900,
      '30m': 1800,
      '1h': 3600,
      '4h': 14400,
      '1d': 86400,
      '1w': 604800
    };
    
    return seconds[timeframe] || 14400;
  }

  updateCache(key, data) {
    this.cache.set(key, {
      data: data,
      timestamp: Date.now()
    });

    // Clean old cache entries
    if (this.cache.size > 100) {
      const oldestKey = this.cache.keys().next().value;
      this.cache.delete(oldestKey);
    }
  }

  clearCache() {
    this.cache.clear();
  }

  async getCurrentPrice(pair) {
    try {
      const ohlcv = await this.fetchOHLCV(pair, '1m', 1);
      if (ohlcv && ohlcv.length > 0) {
        return ohlcv[ohlcv.length - 1].close;
      }
      throw new Error('No price data available');
    } catch (error) {
      console.error('Error fetching current price:', error);
      throw error;
    }
  }

  async getHistoricalData(pair, timeframe, startDate, endDate) {
    // Mock implementation for historical data
    // In real implementation, this would fetch data between specific dates
    const limit = Math.ceil((endDate - startDate) / (this.getSecondsForTimeframe(timeframe) * 1000));
    return this.fetchOHLCV(pair, timeframe, limit);
  }

  validateOHLCVData(data) {
    if (!Array.isArray(data) || data.length === 0) {
      return false;
    }

    return data.every(candle => 
      candle.timestamp &&
      typeof candle.open === 'number' &&
      typeof candle.high === 'number' &&
      typeof candle.low === 'number' &&
      typeof candle.close === 'number' &&
      candle.high >= candle.low &&
      candle.high >= candle.open &&
      candle.high >= candle.close &&
      candle.low <= candle.open &&
      candle.low <= candle.close
    );
  }

  async getMarketId(pair) {
    try {
      // Check cache first
      if (this.marketCache && Date.now() - this.marketCacheTimestamp < this.MARKET_CACHE_DURATION) {
        return this.findMarketIdInCache(pair);
      }
      
      // Fetch fresh market data
      const response = await fetch('https://mainnet.zklighter.elliot.ai/api/v1/orderBooks', {
        method: 'GET',
        headers: {
          'Accept': 'application/json',
          'Content-Type': 'application/json'
        }
      });
      
      if (!response.ok) {
        throw new Error(`Failed to fetch orderBooks: ${response.status}`);
      }
      
      const data = await response.json();
      
      // Update cache
      this.marketCache = data;
      this.marketCacheTimestamp = Date.now();
      
      return this.findMarketIdInCache(pair);
    } catch (error) {
      console.error('Failed to get market ID:', error);
      // Return null to indicate failure
      return null;
    }
  }

  findMarketIdInCache(pair) {
    if (!this.marketCache) return null;
    
    // Extract base and quote from pair (e.g., 'SOL/USDT' -> base: 'SOL', quote: 'USDT')
    const [base, quote] = pair.split('/');
    
    // Handle different response formats
    let markets = [];
    if (Array.isArray(this.marketCache)) {
      markets = this.marketCache;
    } else if (this.marketCache.order_books && Array.isArray(this.marketCache.order_books)) {
      markets = this.marketCache.order_books;
    } else if (this.marketCache.data && Array.isArray(this.marketCache.data)) {
      markets = this.marketCache.data;
    }
    
    // Find market by symbol or base/quote combination
    const market = markets.find(m => {
      // Direct symbol match (e.g., 'SOL' for SOL/USDC markets)
      if (m.symbol === base) return true;
      
      // Check if market has base_symbol and quote_symbol
      if (m.base_symbol && m.quote_symbol) {
        return m.base_symbol === base && (m.quote_symbol === quote || 
               (quote === 'USDT' && m.quote_symbol === 'USDC')); // Handle USDT/USDC equivalence
      }
      
      // Check name field for matching
      if (m.name) {
        return m.name.includes(base) && (m.name.includes(quote) || 
               (quote === 'USDT' && m.name.includes('USDC')));
      }
      
      return false;
    });
    
    if (!market) return null;
    
    // Return market_id or id field
    return String(market.market_id !== undefined ? market.market_id : market.id);
  }
}

export default PriceDataService;