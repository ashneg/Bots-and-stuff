# Fidi Trading System Architecture

## Overview

This document outlines the architecture for the Fidi trading system, designed to support multiple automated trading strategies with a focus on delta-neutral and grid bot strategies across Meteora (DEX) and Lighter (perpetuals) platforms.

## System Architecture

### Core Services

The system is composed of 6 main services that can be deployed independently:

```

 1. API Gateway Service (Port 3001)                      
    - Express API for frontend                           
    - Strategy management endpoints                      
    - Lightweight, can run on small instance            



 2. Market Data Service (Port 3002)                      
    - MEXC WebSocket connections                         
    - Lighter WebSocket connections                      
    - Price aggregation & spread calculation             
    - Technical indicators calculation                   
    - Publishes to Redis pub/sub                         



 3. Strategy Orchestrator Service (Port 3003)            
    - Manages strategy lifecycle                         
    - Spawns/monitors strategy workers                   
    - Resource allocation & limits                       
    - Health checks & recovery                           



 4. Strategy Worker Processes (Dynamic Ports)            
    - One process per strategy instance                  
    - Subscribes to market data via Redis                
    - Executes strategy logic                           
    - Manages Meteora positions                          
    - NO direct Lighter WebSocket here                   



 5. Lighter Market Maker Service (Port 3004)             
    - Dedicated WebSocket connection to Lighter          
    - Low-latency order placement/cancellation           
    - Maintains order book state                         
    - Receives commands from strategies via Redis        
    - Critical for latency (colocate if possible)        



 6. Database & Cache Layer                               
    - PostgreSQL (primary data store)                    
    - Redis (pub/sub + caching)                          
    - TimescaleDB (optional, for market data)           

```

### Data Flow Architecture

```
Market Data Flow:
MEXC/Lighter APIs  Market Data Service  Redis Pub/Sub  Strategy Workers
                                        
                                          Technical Analysis Engine

Strategy Execution Flow:
Strategy Worker  Redis Commands  Lighter Market Maker Service  Lighter API
       
    Meteora APIs (direct connection for LP management)
```

## Service Details

### 1. API Gateway Service
- **Purpose**: Frontend communication and strategy management
- **Technology**: Express.js with JWT authentication
- **Key Endpoints**:
  - `POST /api/strategies` - Create new strategy
  - `GET /api/strategies` - List all strategies
  - `DELETE /api/strategies/:id` - Stop strategy
  - `GET /api/strategies/:id/metrics` - Get strategy performance

### 2. Market Data Service
- **Purpose**: Aggregate market data from multiple exchanges
- **Features**:
  - WebSocket connections to MEXC and Lighter
  - Symbol mapping (Lighter  MEXC)
  - Spread calculation between spot and futures
  - Technical indicators (RSI, Bollinger Bands)
  - Candle data aggregation
- **Output**: Publishes normalized data to Redis channels

### 3. Strategy Orchestrator Service
- **Purpose**: Manage strategy lifecycle and resources
- **Features**:
  - Spawn strategy worker processes
  - Monitor worker health
  - Resource allocation (capital, rate limits)
  - Automatic restart on failure
  - Strategy state persistence

### 4. Strategy Worker Processes
- **Purpose**: Execute individual strategy logic
- **Features**:
  - Isolated process per strategy
  - Subscribe to relevant market data
  - Implement strategy-specific logic
  - Manage Meteora LP positions
  - Send commands to Lighter MM service

### 5. Lighter Market Maker Service
- **Purpose**: Low-latency order management on Lighter
- **Critical Features**:
  - Persistent WebSocket connection to Lighter
  - Order book state management
  - Batch order operations
  - Sub-100ms latency target
- **Why Separate**: 
  - Latency isolation from strategy logic
  - Shared across all strategies
  - Failure isolation
  - Can be colocated near Lighter servers

### 6. Database & Cache Layer
- **PostgreSQL**: 
  - Strategy configurations
  - Trade history
  - Position tracking
  - Performance metrics
- **Redis**:
  - Pub/Sub for real-time communication
  - Market data caching
  - Strategy state caching

## Deployment Options

### Option 1: AWS (Production-Ready)

| Service | Instance Type | Purpose | Monthly Cost |
|---------|--------------|---------|--------------|
| API Gateway | t3.small (2 vCPU, 2GB) | Frontend API | $15 |
| Market Data | t3.medium (2 vCPU, 4GB) | WebSocket connections | $30 |
| Strategy Orchestrator | t3.small (2 vCPU, 2GB) | Worker management | $15 |
| Strategy Workers (x5) | t3.small each | Strategy execution | $75 |
| Lighter MM Service | c5.large (2 vCPU, 4GB) | Low latency trading | $62 |
| RDS PostgreSQL | db.t3.small | Database | $25 |
| ElastiCache Redis | cache.t3.micro | Pub/Sub & caching | $12 |
| **Total** | | | **~$234/month** |

### Option 2: DigitalOcean (Budget-Friendly)

| Service | Droplet Size | Purpose | Monthly Cost |
|---------|--------------|---------|--------------|
| API + Orchestrator | 2GB droplet | Combined services | $12 |
| Market Data | 4GB droplet | WebSocket connections | $24 |
| Strategy Workers (x5) | 1GB droplets | Strategy execution | $30 |
| Lighter MM Service | 4GB droplet | Trading engine | $24 |
| Managed PostgreSQL | Basic plan | Database | $15 |
| Managed Redis | Basic plan | Pub/Sub | $15 |
| **Total** | | | **~$120/month** |

### Option 3: Kubernetes Deployment

```yaml
# Resource allocations for K8s deployment
services:
  api-gateway:
    cpu: 0.5
    memory: 1Gi
    replicas: 2
  
  market-data:
    cpu: 1
    memory: 2Gi
    replicas: 1
  
  strategy-orchestrator:
    cpu: 0.5
    memory: 1Gi
    replicas: 1
  
  strategy-worker:
    cpu: 0.5
    memory: 1Gi
    replicas: 5  # one per strategy
  
  lighter-mm-service:
    cpu: 2
    memory: 4Gi
    replicas: 1
    nodeSelector:
      node-type: performance  # Pin to high-performance node
```

Estimated cost: $150-200/month depending on provider

## Scaling Considerations

### Current Design (5 Strategies)
- One worker process per strategy
- Shared market data service
- Single Lighter MM service

### Scaling to 10+ Strategies
1. **Market Data Service**: Add replica for redundancy
2. **Lighter MM Service**: Consider sharding by symbol
3. **Redis**: Upgrade to cluster mode
4. **PostgreSQL**: Add read replicas

### Scaling to 50+ Strategies
1. **Kubernetes**: Essential for orchestration
2. **Service Mesh**: For inter-service communication
3. **Message Queue**: Replace Redis pub/sub with Kafka
4. **Dedicated Infrastructure**: Consider bare metal for Lighter MM

## Technical Implementation Details

### Strategy Pattern Architecture

```javascript
// Base strategy interface
class BaseStrategy {
  constructor(config) {
    this.strategyId = config.strategyId;
    this.capital = config.capital;
    this.riskParams = config.riskParams;
  }
  
  async onMarketData(data) { /* Override in subclass */ }
  async onRebalanceTrigger(reason) { /* Override in subclass */ }
  async calculatePositionSize() { /* Override in subclass */ }
}

// Strategy implementations
class DeltaNeutralStrategy extends BaseStrategy {
  async calculateRanges(spotPrice, futuresPrice) {
    const spread = (futuresPrice - spotPrice) / spotPrice;
    const adjustment = spread * this.config.spreadMultiplier;
    return {
      lower: spotPrice * (1 - this.config.rangePercent - adjustment),
      upper: spotPrice * (1 + this.config.rangePercent + adjustment)
    };
  }
}

class GridBotStrategy extends BaseStrategy {
  async calculateGridLevels(currentPrice) {
    // Implementation for grid levels
  }
}
```

### Market Data Aggregation

```javascript
class MarketDataService {
  constructor() {
    this.exchanges = {
      lighter: new LighterWebSocket(),
      mexc: new MEXCWebSocket()
    };
    
    this.symbolMappings = new Map([
      ['SOL-PERP', 'SOLUSDT'],
      ['ETH-PERP', 'ETHUSDT'],
      // ... more mappings
    ]);
  }
  
  async getSpreadData(lighterSymbol) {
    const mexcSymbol = this.symbolMappings.get(lighterSymbol);
    const futuresPrice = this.exchanges.lighter.getPrice(lighterSymbol);
    const spotPrice = this.exchanges.mexc.getPrice(mexcSymbol);
    
    return {
      futures: futuresPrice,
      spot: spotPrice,
      spread: (futuresPrice - spotPrice) / spotPrice,
      timestamp: Date.now()
    };
  }
}
```

### Lighter Market Maker Service

```javascript
class LighterMarketMakerService {
  constructor() {
    this.orderBooks = new Map();
    this.wsConnection = new WebSocket(LIGHTER_WS_URL);
    this.redisSubscriber = redis.createClient();
    
    // Pre-allocated buffers for performance
    this.orderBuffer = new Array(100);
    this.cancelBuffer = new Array(100);
  }
  
  async processStrategyCommand(command) {
    switch(command.type) {
      case 'UPDATE_RANGE':
        await this.updateMakerOrders(command);
        break;
      case 'EMERGENCY_CLOSE':
        await this.cancelAllOrders(command.symbol);
        break;
      case 'ADJUST_POSITION':
        await this.adjustPosition(command);
        break;
    }
  }
  
  async updateMakerOrders({ symbol, ranges, liquidity }) {
    // Cancel existing orders
    const existingOrders = this.orderBooks.get(symbol);
    if (existingOrders) {
      await this.batchCancel(existingOrders);
    }
    
    // Place new orders across the range
    const orders = this.calculateOrderDistribution(ranges, liquidity);
    await this.batchPlace(orders);
    
    this.orderBooks.set(symbol, orders);
  }
}
```

## Monitoring and Observability

### Key Metrics to Track

1. **System Health**
   - Service uptime
   - WebSocket connection status
   - Redis pub/sub latency
   - Database connection pool usage

2. **Trading Performance**
   - Order placement latency (target: <100ms)
   - Rebalance frequency
   - Spread capture rate
   - Position delta accuracy

3. **Financial Metrics**
   - PnL per strategy
   - Capital utilization
   - Fee expenditure
   - Slippage costs

### Monitoring Stack

```yaml
monitoring:
  metrics:
    - prometheus
    - grafana
  
  logs:
    - elasticsearch
    - logstash
    - kibana
  
  alerts:
    - pagerduty
    - slack
  
  tracing:
    - opentelemetry
    - jaeger
```

## Security Considerations

1. **API Security**
   - JWT authentication for all endpoints
   - Rate limiting per user/IP
   - Input validation and sanitization

2. **Private Key Management**
   - Use hardware security modules (HSM) in production
   - Encrypt keys at rest
   - Rotate keys regularly

3. **Network Security**
   - VPC isolation for internal services
   - TLS for all external connections
   - IP whitelisting for exchange APIs

4. **Operational Security**
   - Audit logging for all trades
   - Automated anomaly detection
   - Kill switches for emergency stops

## Deployment Pipeline

### Development Environment
```bash
# Local development with docker-compose
docker-compose up -d postgres redis
npm run dev:api-gateway
npm run dev:market-data
npm run dev:strategy-worker
```

### Staging Environment
- Mirror of production with reduced resources
- Connected to testnet exchanges
- Continuous deployment from develop branch

### Production Deployment
1. **Infrastructure as Code**: Terraform for cloud resources
2. **CI/CD Pipeline**: GitHub Actions  Docker  K8s
3. **Blue/Green Deployment**: Zero-downtime updates
4. **Rollback Strategy**: Automated on health check failures

## Disaster Recovery

### Backup Strategy
- PostgreSQL: Daily snapshots + continuous WAL archiving
- Redis: AOF persistence for critical data
- Configuration: Version controlled in Git

### Recovery Procedures
1. **Service Failure**: Auto-restart with exponential backoff
2. **Data Corruption**: Restore from last known good snapshot
3. **Complete Outage**: Failover to DR region (RTO: 15 minutes)

## Future Enhancements

### Phase 1 (Current)
- Delta-neutral strategy
- Basic rebalancing
- Manual monitoring

### Phase 2 (Q2 2024)
- Technical indicator integration
- Grid bot strategy
- Automated alerts

### Phase 3 (Q3 2024)
- Multi-exchange arbitrage
- ML-based range prediction
- Mobile app for monitoring

### Phase 4 (Q4 2024)
- Institutional features
- API for external strategies
- Backtesting framework

## Conclusion

This architecture provides a scalable, maintainable foundation for running multiple trading strategies. The separation of concerns ensures that each component can be optimized independently, while the event-driven design allows for real-time responsiveness to market conditions.

Key benefits:
- **Scalability**: Easy to add new strategies or exchanges
- **Reliability**: Isolated failures with automatic recovery
- **Performance**: Sub-100ms latency for critical operations
- **Flexibility**: Pluggable strategy system for future algorithms
