#  Fidi Finance Strategy Runner - Startup Guide

##  Prerequisites

### Required Software
- **Node.js** >= 18.0.0
- **Docker** and **Docker Compose**
- **Git**

### Environment Setup
1. **Clone the repository**:
   ```bash
   git clone <your-repo-url>
   cd fidiVaults
   ```

2. **Install dependencies**:
   ```bash
   # Install strategy runner dependencies
   cd strategies/strategy-runner
   npm install
   
   # Install frontend API dependencies
   cd ../../frontend-api
   npm install
   ```

##  Configuration

### 1. Strategy Runner Configuration
Create environment file:
```bash
cd strategies/strategy-runner
cp .env.example .env
```

Edit `.env` with your configuration:
```env
# Strategy Runner Configuration
STRATEGY_RUNNER_PORT=3000
MAX_WORKERS=10
LOG_LEVEL=info

# Solana Configuration
SOLANA_RPC_URL=https://api.mainnet-beta.solana.com
WALLET_PUBLIC_KEY=your_wallet_public_key
PRIVATE_KEY=your_private_key

# Lighter Exchange Configuration
LIGHTER_API_URL=https://mainnet.zklighter.elliot.ai
LIGHTER_WS_URL=wss://mainnet.zklighter.elliot.ai/stream
LIGHTER_API_KEY=your_lighter_api_key
LIGHTER_SECRET=your_lighter_secret

# Database (Optional)
DATABASE_URL=postgresql://user:password@localhost:5432/fidi_strategies
```

### 2. Frontend API Configuration
```bash
cd frontend-api
```

Edit `.env` or set environment variables:
```env
PORT=3001
STRATEGY_SERVICE_URL=http://localhost:3000
NODE_ENV=development
```

##  **Quick Start (All Services)**

### ** One-Command Startup**
```bash
# Linux/macOS - Starts everything automatically
./start-all.sh

# Windows
start-all.bat

# Or using npm
npm start
```

### ** What the start script does:**
-  Checks prerequisites (Docker, Node.js, npm)
-  Checks for port conflicts
-  Starts all Docker services
-  Waits for services to be ready
-  Installs frontend dependencies
-  Starts frontend development server
-  Displays service URLs and health status
-  Provides test commands

##  Docker Deployment (Manual)

### Quick Start with Docker Compose
```bash
# From project root
docker-compose up -d

# Or using npm
npm run start:docker
```

### Development with Hot Reload
```bash
# From project root
docker-compose -f docker-compose.yml -f docker-compose.dev.yml up

# Or using npm
npm run start:dev
```

### Individual Services
```bash
# Strategy Runner only
docker-compose up strategy-runner

# Frontend API only
docker-compose up frontend-api

# All exchange services
docker-compose up lighter-service mexc-service
```

##  Local Development

### 1. Start Strategy Runner
```bash
cd strategies/strategy-runner

# Development with hot reload
npm run dev

# Production mode
npm start

# Run tests
npm test
```

### 2. Start Frontend API
```bash
cd frontend-api

# Development mode
npm run dev

# Production mode
npm start
```

### 3. Start Exchange Services (Optional)
```bash
# Lighter Exchange Service
cd exchanges/lighter-service
python -m venv venv
source venv/bin/activate  # On Windows: venv\Scripts\activate
pip install -r requirements.txt
python main.py

# MEXC Exchange Service
cd exchanges/mexc-service
python -m venv venv
source venv/bin/activate  # On Windows: venv\Scripts\activate
pip install -r requirements.txt
python mexc_service.py
```

##  Testing the System

### 1. Basic Health Check
```bash
# Strategy Runner health
curl http://localhost:3000/health

# Frontend API health
curl http://localhost:3001/health
```

### 2. Run Integration Tests
```bash
cd strategies/strategy-runner
node src/test/test-worker-system.js
```

### 3. Create a Test Strategy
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

##  API Endpoints

### Strategy Management
- **POST** `/api/strategies` - Create new strategy
- **GET** `/api/strategies` - List all strategies
- **GET** `/api/strategies/:id` - Get strategy details
- **PUT** `/api/strategies/:id/config` - Update strategy config
- **POST** `/api/strategies/:id/pause` - Pause strategy
- **POST** `/api/strategies/:id/resume` - Resume strategy
- **DELETE** `/api/strategies/:id` - Stop strategy

### Monitoring
- **GET** `/api/stats` - Get aggregated statistics
- **GET** `/api/strategy-templates` - Get available strategy templates

##  Configuration Options

### Strategy Configuration
```json
{
  "strategyType": "delta-neutral",
  "name": "My Delta Neutral Strategy",
  "originalAsset": "SOL",
  "originalAmount": 2.0,
  "pair": "SOL/USDC",
  "targetQuoteAsset": "USDC",
  "lighterInstrument": "SOL-PERP",
  "rangePercent": 5,
  "maxSlippage": 0.5,
  "strategyId": "unique-strategy-id"
}
```

### Worker Configuration
```javascript
{
  port: 3000,              // Strategy runner port
  maxWorkers: 10,          // Maximum concurrent strategies
  reconnectInterval: 5000, // WebSocket reconnect interval
  outOfRangeThreshold: 30000, // 30s before rebalancing
  heartbeatInterval: 30000    // WebSocket heartbeat interval
}
```

##  Monitoring and Logs

### Convenient Scripts
```bash
# Install all dependencies
npm run install:all

# View all logs
npm run logs

# View specific service logs
npm run logs:strategy
npm run logs:api

# Check service status
npm run status

# Health check
npm run health

# Stop all services
npm run stop

# Restart services
npm run restart

# Clean everything (remove containers and volumes)
npm run clean
```

### Manual Docker Commands
```bash
# Docker logs
docker-compose logs -f strategy-runner
docker-compose logs -f frontend-api

# Local development logs
# Logs are printed to console with structured format
```

### Monitor Strategy Status
```bash
# Get all running strategies
curl http://localhost:3001/api/strategies

# Get aggregated statistics
curl http://localhost:3001/api/stats
```

##  Troubleshooting

### Common Issues

1. **WebSocket Connection Failed (404)**
   - Check Lighter API credentials
   - Verify WebSocket URL in configuration
   - Expected in test environment without credentials

2. **Strategy Worker Crashes**
   - Check logs for specific error messages
   - Verify environment variables are set
   - Ensure all dependencies are installed

3. **Port Already in Use**
   ```bash
   # Find process using port
   lsof -i :3000
   
   # Kill process
   kill -9 <PID>
   ```

4. **Docker Build Issues**
   ```bash
   # Clean rebuild
   docker-compose down
   docker-compose build --no-cache
   docker-compose up
   ```

### Debug Mode
```bash
# Enable debug logging
export LOG_LEVEL=debug

# Or in .env file
LOG_LEVEL=debug
```

##  Strategy Flow

### Current Implementation Flow:
1. **User creates strategy** via frontend with Meteora DLMM details
2. **50/50 asset swap** using Jupiter aggregator
3. **Open Meteora DLMM position** with 50% amount
4. **Open Lighter short position** with remaining 50%
5. **WebSocket monitoring** for real-time price tracking
6. **30-second threshold** before triggering rebalance
7. **Sequential rebalancing**: Close Lighter  Close Meteora  Swap back  Reopen

### Key Features:
-  Worker thread isolation
-  WebSocket price monitoring
-  Automatic recovery and health checks
-  Jupiter-based asset swapping
-  REST API for strategy management
-  Real-time status tracking

##  Development Notes

- **WebSocket 404 errors** are expected in test environment without Lighter credentials
- **Mock prices** are used when external APIs are unavailable
- **Worker threads** provide isolation between strategies
- **Monitoring service** handles all timing and rebalancing logic

##  Next Steps for Production

1. Configure real Lighter API credentials
2. Implement transaction signing for Jupiter swaps
3. Set up real Meteora DLMM pool interactions
4. Add frontend interface for strategy creation
5. Configure production database
6. Set up monitoring and alerting
7. Implement backup and recovery procedures

---

For questions or issues, check the logs first, then refer to the troubleshooting section above.