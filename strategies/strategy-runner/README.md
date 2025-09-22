# Single Strategy Runner

Express server that runs the delta neutral trading strategy for Fidi Vaults.

## Features

- Delta neutral strategy with Meteora LP and Lighter short positions
- 30-second monitoring intervals
- Automatic rebalancing when price exits range
- PostgreSQL integration for metrics storage
- RESTful API for strategy control

## Setup

1. Install dependencies:
```bash
npm install
```

2. Set up environment variables:
```bash
cp .env.example .env
# Edit .env with your configuration
```

3. Run locally:
```bash
npm start
```

## API Endpoints

- `GET /health` - Health check
- `POST /start` - Start strategy with config
- `POST /stop` - Stop running strategy
- `GET /status` - Get current strategy status

## Deployment

Deploy to Railway using the Dockerfile provided.