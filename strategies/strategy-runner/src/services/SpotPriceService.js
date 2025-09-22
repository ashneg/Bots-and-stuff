import fetch from 'node-fetch';

class SpotPriceService {
  constructor() {
    this.instrumentMapping = {};
    this.priceCache = new Map();
    this.mexcSymbolsCache = null;
    this.mexcSymbolsCacheTimestamp = 0;
    this.MEXC_SYMBOLS_CACHE_DURATION = 60 * 60 * 1000; // 1 hour
    this.PRICE_CACHE_DURATION = 30 * 1000; // 30 seconds
    this.MAPPING_REFRESH_INTERVAL = 5 * 60 * 1000; // 5 minutes
    
    // Start automatic refresh
    this.refreshInstrumentMapping();
    setInterval(() => this.refreshInstrumentMapping(), this.MAPPING_REFRESH_INTERVAL);
  }

  async refreshInstrumentMapping() {
    try {
      console.log('Refreshing instrument mapping...');
      
      // Fetch Lighter instruments
      const lighterResponse = await fetch('https://mainnet.zklighter.elliot.ai/api/v1/orderBooks', {
        headers: {
          'Accept': 'application/json',
          'Content-Type': 'application/json'
        }
      });
      
      if (!lighterResponse.ok) {
        throw new Error(`Failed to fetch Lighter instruments: ${lighterResponse.status}`);
      }
      
      const lighterData = await lighterResponse.json();
      
      // Fetch MEXC symbols
      const mexcResponse = await fetch('https://api.mexc.com/api/v3/defaultSymbols', {
        headers: {
          'Accept': 'application/json',
          'Content-Type': 'application/json'
        }
      });
      
      if (!mexcResponse.ok) {
        throw new Error(`Failed to fetch MEXC symbols: ${mexcResponse.status}`);
      }
      
      const mexcData = await mexcResponse.json();
      const mexcSymbols = mexcData.data || [];
      
      // Update cache
      this.mexcSymbolsCache = mexcSymbols;
      this.mexcSymbolsCacheTimestamp = Date.now();
      
      // Create mapping
      const mapping = {};
      const markets = lighterData.order_books || lighterData.markets || [];
      
      for (const market of markets) {
        const baseSymbol = market.symbol; // e.g., "ETH"
        const mexcSymbol = `${baseSymbol}USDC`;
        
        // Check if MEXC has this symbol
        if (mexcSymbols.includes(mexcSymbol)) {
          mapping[baseSymbol] = {
            mexcSymbol: mexcSymbol,
            lighterId: market.market_id || market.id,
            lastUpdated: Date.now()
          };
          console.log(`Mapped ${baseSymbol} -> ${mexcSymbol}`);
        } else {
          // Try USDT as fallback
          const mexcSymbolUSDT = `${baseSymbol}USDT`;
          if (mexcSymbols.includes(mexcSymbolUSDT)) {
            mapping[baseSymbol] = {
              mexcSymbol: mexcSymbolUSDT,
              lighterId: market.market_id || market.id,
              lastUpdated: Date.now()
            };
            console.log(`Mapped ${baseSymbol} -> ${mexcSymbolUSDT} (USDT fallback)`);
          }
        }
      }
      
      this.instrumentMapping = mapping;
      console.log(`Instrument mapping refreshed: ${Object.keys(mapping).length} symbols mapped`);
      
    } catch (error) {
      console.error('Failed to refresh instrument mapping:', error);
    }
  }

  async getSpotPrice(lighterSymbol) {
    try {
      // Extract base symbol from pairs like "SOL/USDT"
      const baseSymbol = lighterSymbol.split('/')[0];
      
      // Check cache first
      const cacheKey = `spot_${baseSymbol}`;
      const cached = this.priceCache.get(cacheKey);
      
      if (cached && Date.now() - cached.timestamp < this.PRICE_CACHE_DURATION) {
        return cached.price;
      }
      
      // Get mapping
      const mapping = this.instrumentMapping[baseSymbol];
      if (!mapping) {
        throw new Error(`No MEXC mapping found for ${baseSymbol}`);
      }
      
      // Fetch current price from MEXC ticker
      const url = `https://api.mexc.com/api/v3/ticker/price?symbol=${mapping.mexcSymbol}`;
      const response = await fetch(url, {
        headers: {
          'Accept': 'application/json',
          'Content-Type': 'application/json'
        }
      });
      
      if (!response.ok) {
        throw new Error(`Failed to fetch MEXC price: ${response.status}`);
      }
      
      const data = await response.json();
      const spotPrice = parseFloat(data.price);
      
      // Update cache
      this.priceCache.set(cacheKey, {
        price: spotPrice,
        timestamp: Date.now()
      });
      
      return spotPrice;
      
    } catch (error) {
      console.error(`Error fetching spot price for ${lighterSymbol}:`, error);
      throw error;
    }
  }

  async getSpotCandles(lighterSymbol, interval = '1h', limit = 100) {
    try {
      // Extract base symbol from pairs like "SOL/USDT"
      const baseSymbol = lighterSymbol.split('/')[0];
      
      // Get mapping
      const mapping = this.instrumentMapping[baseSymbol];
      if (!mapping) {
        throw new Error(`No MEXC mapping found for ${baseSymbol}`);
      }
      
      // Map interval to MEXC format
      const mexcInterval = this.mapIntervalToMEXC(interval);
      
      // Fetch klines from MEXC
      const url = `https://api.mexc.com/api/v3/klines`;
      const params = new URLSearchParams({
        symbol: mapping.mexcSymbol,
        interval: mexcInterval,
        limit: limit.toString()
      });
      
      const response = await fetch(`${url}?${params}`, {
        headers: {
          'Accept': 'application/json',
          'Content-Type': 'application/json'
        }
      });
      
      if (!response.ok) {
        throw new Error(`Failed to fetch MEXC klines: ${response.status}`);
      }
      
      const data = await response.json();
      
      // Transform to standard format
      return data.map(candle => ({
        timestamp: candle[0],
        open: parseFloat(candle[1]),
        high: parseFloat(candle[2]),
        low: parseFloat(candle[3]),
        close: parseFloat(candle[4]),
        volume: parseFloat(candle[5])
      }));
      
    } catch (error) {
      console.error(`Error fetching spot candles for ${lighterSymbol}:`, error);
      throw error;
    }
  }

  async getSpotPerpDelta(lighterSymbol, perpPrice) {
    try {
      const spotPrice = await this.getSpotPrice(lighterSymbol);
      const basis = (perpPrice - spotPrice) / spotPrice;
      
      return {
        spotPrice,
        perpPrice,
        basis,
        basisPercent: basis * 100
      };
    } catch (error) {
      console.error(`Error calculating spot/perp delta for ${lighterSymbol}:`, error);
      throw error;
    }
  }

  adjustRangeForSpot(perpRange, delta) {
    // Simple shift based on basis
    const shift = delta.spotPrice * delta.basis;
    
    return {
      upperBound: perpRange.upperBound - shift,
      lowerBound: perpRange.lowerBound - shift,
      width: perpRange.upperBound - perpRange.lowerBound, // Same width
      centerPrice: delta.spotPrice,
      basis: delta.basis,
      basisPercent: delta.basisPercent,
      perpPrice: delta.perpPrice,
      spotPrice: delta.spotPrice
    };
  }

  mapIntervalToMEXC(interval) {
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
    
    return mapping[interval] || '1h';
  }

  // Helper method to check if we have a mapping for a symbol
  hasMapping(lighterSymbol) {
    const baseSymbol = lighterSymbol.split('/')[0];
    return !!this.instrumentMapping[baseSymbol];
  }

  // Get all available mappings
  getAvailableMappings() {
    return Object.keys(this.instrumentMapping);
  }
}

export default SpotPriceService;