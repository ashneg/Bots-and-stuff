# Fidi Finance - Multi-Strategy Trading Platform

A modular trading platform that runs automated strategies across different exchanges with WebSocket monitoring and worker thread isolation.

## Quick Start

### **One Command to Rule Them All**

```bash
# Linux/macOS
./start-all.sh

# Windows  
start-all.bat

# Using npm
npm start
```

**That's it!** The script will:
- Check prerequisites
- Start all Docker services  
- Launch frontend development server
- Display service URLs and health status

## **Service URLs**

After startup, access these services:

- **Strategy Runner API**: http://localhost:3000
- **Frontend API**: http://localhost:3001  
- **Frontend App**: http://localhost:5173 (or 3000)
- **Lighter Service**: http://localhost:8000
- **MEXC Service**: http://localhost:8001

## **Convenient Scripts**

```bash
# Install all dependencies
npm run install:all

# Docker only (no frontend)
npm run start:docker

# Development mode with hot reload
npm run start:dev

# View logs
npm run logs

# Check service status  
npm run status

# Health check
npm run health

# Stop all services
npm run stop

# Restart services
npm run restart

# Clean everything
npm run clean
```

## **Test Strategy Creation**

```bash
curl -X POST http://localhost:3001/api/strategies \
  -H "Content-Type: application/json" \
  -d '{
    "strategyType": "delta-neutral",
    "name": "Test Strategy",
    "originalAsset": "SOL",
    "originalAmount": 2.0,
    "pair": "SOL/USDC",
    "targetQuoteAsset": "USDC",
    "lighterInstrument": "SOL-PERP",
    "rangePercent": 5,
    "strategyId": "test-strategy-1"
  }'
```

## **Current Strategy Flow**

**User creates strategy**  **50/50 asset swap (Jupiter)**  **Meteora DLMM position**  **Lighter short hedge**  **WebSocket monitoring**  **30s rebalance threshold**  **Sequential rebalancing**

## **Architecture**

- **Worker Threads**: Isolated strategy execution
- **WebSocket Monitoring**: Real-time price tracking via Lighter API
- **Sequential Rebalancing**: Close Lighter  Close Meteora  Swap  Reopen
- **Smart Timing**: 30-second threshold before rebalancing
- **Health Checks**: Automatic recovery and monitoring
- **Jupiter Integration**: Optimal asset swapping

## Architecture

```
        
   Frontend API       Strategy Runner      Exchange APIs   
   (Node.js)        (Node.js)      (Multi-lang)    
   Port: 3001           Port: 3000                         
          Lighter (Py)  
                                                 Port: 3002    
                                                MEXC (Py)     
                                                 Port: 3004    
                                              
```

### Services

- **Frontend API** - REST API for external integrations and monitoring
- **Strategy Runner** - Core trading strategy execution engine
- **Lighter Service** - Lighter Exchange integration (Python)
- **MEXC Service** - MEXC Exchange integration (Python)

## Quick Start

### Prerequisites
- Docker & Docker Compose
- `.env` file with required configuration

### One-Command Start
```bash
make up
```

### Development Mode
```bash
make dev
```

## **Documentation**

- **[Complete Setup Guide](STARTUP_GUIDE.md)** - Detailed installation and configuration
- **[Environment Setup](strategies/strategy-runner/.env.example)** - Configuration examples
- **[Docker Configuration](docker-compose.yml)** - Container setup

## **Prerequisites**

- **Node.js** >= 18.0.0
- **Docker** & **Docker Compose**
- **Git**

## **Key Features**

- **Multi-Worker Architecture** - Run multiple strategies simultaneously
- **Real-Time WebSocket Monitoring** - Lighter exchange price feeds
- **Intelligent Rebalancing** - 30-second threshold logic
- **Jupiter DEX Integration** - Optimal asset swapping
- **Health Monitoring** - Automatic recovery systems
- **REST API** - Complete strategy lifecycle management
- **Docker Ready** - Easy deployment and scaling
- **Delta Neutral Strategies** - Meteora LP + Lighter hedge

## **Troubleshooting**

```bash
# Port conflicts?
./start-all.sh  # Will detect and warn about conflicts

# Services not starting?
npm run logs    # Check logs for errors

# Need fresh start?
npm run clean   # Remove everything and restart
npm start       # Start again
```

## **Next Steps**

1. **Configure real API keys** in `.env` files
2. **Set up production database** connections  
3. **Add frontend interface** for strategy management
4. **Configure monitoring/alerting** for production

---

**Pro Tip**: Use `./start-all.sh` for development - it handles everything automatically!

**Need help?** Check the [complete startup guide](STARTUP_GUIDE.md) for detailed instructions.

## Alternative Commands (Make)

Run `make help` to see all available commands:

```bash
Fidi Finance - Multi-Strategy Trading Platform

Available commands:
  backup          Backup application data
  build           Build all Docker images
  clean           Clean up containers, volumes, and images
  clean-all       Remove everything including images
  dev             Start all services in development mode
  down            Stop all services
  frontend        Start only frontend API
  health          Check health of all services
  help            Show this help message
  lighter         Start only Lighter exchange service
  logs            Show logs for all services
  logs-frontend   Show frontend API logs
  logs-lighter    Show Lighter service logs
  logs-mexc       Show MEXC service logs
  logs-strategy   Show strategy runner logs
  mexc            Start only MEXC exchange service
  prod-deploy     Deploy to production
  restart         Restart all services
  setup           Setup environment and dependencies
  shell-frontend  Access frontend API shell
  shell-lighter   Access Lighter service shell
  shell-mexc      Access MEXC service shell
  shell-strategy  Access strategy runner shell
  start           Alias for 'up'
  status          Show service status
  stop            Alias for 'down'
  strategy        Start only strategy runner
  test            Run tests for all services
  test-integration Run integration tests
  up              Start all services in production mode

Services:
  Strategy Runner   - http://localhost:3000
  Frontend API      - http://localhost:3001
  Lighter Service   - http://localhost:3002
  MEXC Service      - http://localhost:3004
```

## Configuration

Create a `.env` file in the root directory with the following variables:

```env
# Solana Configuration
SOLANA_RPC_URL=https://mainnet.helius-rpc.com/?api-key=your_key_here

# Lighter Exchange
LIGHTER_API_URL=https://mainnet.zklighter.elliot.ai
LIGHTER_API_KEY=your_lighter_api_key
LIGHTER_PRIVATE_KEY=your_lighter_private_key
LIGHTER_ACCOUNT_INDEX=19318
LIGHTER_API_KEY_INDEX=2

# MEXC Exchange
MEXC_API_URL=https://contract.mexc.com
MEXC_TOKEN=your_mexc_token

# Meteora & Jupiter
METEORA_PRIVATE_KEY=[your_meteora_private_key]
JUPITER_PRIVATE_KEY=[your_jupiter_private_key]
JUPITER_SLIPPAGE_BPS=100

# Application
NODE_ENV=development
LOG_LEVEL=info
```

## Monitoring

### Health Checks
```bash
make health
```

### Service Status
```bash
make status
```

### View Logs
```bash
# All services
make logs

# Specific service
make logs-lighter
make logs-mexc
make logs-strategy
make logs-frontend
```

## Testing

### Integration Tests
```bash
make test-integration
```

### Service Tests
```bash
make test
```

## Service Details

### Lighter Service
- **Language**: Python
- **Port**: 3002
- **Features**: Real order execution, position management
- **Health**: `GET http://localhost:3002/health`

### MEXC Service  
- **Language**: Python
- **Port**: 3004
- **Features**: Futures trading, market data
- **Health**: `GET http://localhost:3004/health`

### Strategy Runner
- **Language**: Node.js
- **Port**: 3000
- **Features**: Strategy orchestration, risk management
- **Health**: `GET http://localhost:3000/health`

### Frontend API
- **Language**: Node.js
- **Port**: 3001
- **Features**: External API, monitoring dashboard
- **Health**: `GET http://localhost:3001/health`

## Security

- All services run as non-root users
- Environment variables for sensitive data
- Health checks for service monitoring
- Container isolation and networking

## Development

### Adding New Strategies
1. Create strategy in `strategies/` directory
2. Add service to `docker-compose.yml`
3. Update Makefile with new commands
4. Test with `make test-integration`

### Adding New Exchanges
1. Create service in `exchanges/` directory
2. Add Dockerfile and requirements
3. Update Docker Compose configuration
4. Add health checks and monitoring

## Production Deployment

```bash
# Build and deploy
make prod-deploy

# Monitor deployment
make health
make status
```

## Troubleshooting

### Service Won't Start
```bash
# Check logs
make logs-[service-name]

# Rebuild containers
make clean
make build
make up
```

### Network Issues
```bash
# Check service connectivity
make test-integration

# Access service shell
make shell-[service-name]
```

## Performance

- **Microservices**: Independent scaling per service
- **Container Isolation**: Resource allocation and limits
- **Health Monitoring**: Automatic restart on failure
- **Volume Persistence**: Data survives container restarts

---
