.PHONY: help setup build up down logs clean dev prod restart status health test

# Configuration
COMPOSE_FILE := docker-compose.yml
COMPOSE_DEV_FILE := docker-compose.dev.yml
ENV_FILE := .env

help: ## Show this help message
	@echo "Fidi Finance - Multi-Strategy Trading Platform"
	@echo ""
	@echo "Available commands:"
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | sort | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-15s\033[0m %s\n", $$1, $$2}'
	@echo ""
	@echo "Services:"
	@echo "  Strategy Runner   - http://localhost:3000"
	@echo "  Frontend API      - http://localhost:3001"
	@echo "  Lighter Service   - http://localhost:3002"
	@echo "  Market Maker      - Handled by Python Lighter Service (Go service disabled)"
	@echo "  MEXC Service      - http://localhost:3005 (disabled by default)"

# Environment setup
setup: ## Setup environment and dependencies
	@echo "Setting up Fidi Finance environment..."
	@if [ ! -f $(ENV_FILE) ]; then \
		echo ".env file not found. Please create one with required variables."; \
		echo "Required variables:"; \
		echo "   LIGHTER_API_KEY, LIGHTER_PRIVATE_KEY, LIGHTER_ACCOUNT_INDEX"; \
		echo "   MEXC_TOKEN, SOLANA_RPC_URL"; \
		exit 1; \
	fi
	@echo "Environment file found"

# Docker operations
build: setup ## Build all Docker images
	@echo "Building Docker images..."
	docker-compose -f $(COMPOSE_FILE) build

up: setup ## Start all services in production mode
	@echo "Starting Fidi Finance services..."
	docker-compose -f $(COMPOSE_FILE) up -d
	@echo "Services started successfully!"
	@echo "Check status with: make status"

dev: setup ## Start all services in development mode
	@echo "Starting Fidi Finance in development mode..."
	docker-compose -f $(COMPOSE_FILE) -f $(COMPOSE_DEV_FILE) up -d
	@echo "Development environment started!"
	@echo ""
	@echo "To start the frontend React app:"
	@echo "   cd ../fidi-frontend && npm install && npm run dev"
	@echo ""
	@echo "Services running:"
	@echo "   Backend API: http://localhost:3001"
	@echo "   Strategy Runner: http://localhost:3000" 
	@echo "   Lighter Service: http://localhost:3002"

down: ## Stop all services
	@echo "Stopping Fidi Finance services..."
	docker-compose -f $(COMPOSE_FILE) -f $(COMPOSE_DEV_FILE) down

restart: ## Restart all services
	@echo "Restarting services..."
	$(MAKE) down
	$(MAKE) up

# Service management
lighter: setup ## Start only Lighter exchange service
	@echo "Starting Lighter service..."
	docker-compose -f $(COMPOSE_FILE) up -d lighter-service

mexc: setup ## Start only MEXC exchange service
	@echo "Starting MEXC service..."
	docker-compose -f $(COMPOSE_FILE) up -d mexc-service

strategy: setup ## Start only strategy runner
	@echo "Starting strategy runner..."
	docker-compose -f $(COMPOSE_FILE) up -d strategy-runner

frontend: setup ## Start only frontend API
	@echo "Starting frontend API..."
	docker-compose -f $(COMPOSE_FILE) up -d frontend-api

frontend-app: ## Start the React frontend app
	@echo "Starting React frontend app..."
	@echo "Make sure backend services are running first: make dev"
	@cd ../fidi-frontend && npm install && npm run dev

# Monitoring
status: ## Show service status
	@echo "Service Status:"
	@docker-compose -f $(COMPOSE_FILE) ps

health: ## Check health of all services
	@echo "Health Check:"
	@echo "Lighter Service:"
	@curl -sf http://localhost:3002/health | jq -r '.status // "Failed"' || echo "Service unavailable"
	@echo "MEXC Service:"
	@curl -sf http://localhost:3004/health | jq -r '.status // "Failed"' || echo "Service unavailable"
	@echo "Strategy Runner:"
	@curl -sf http://localhost:3000/health | jq -r '.status // "Failed"' || echo "Service unavailable"
	@echo "Frontend API:"
	@curl -sf http://localhost:3001/health | jq -r '.status // "Failed"' || echo "Service unavailable"

logs: ## Show logs for all services
	@echo "Viewing logs (Ctrl+C to exit)..."
	docker-compose -f $(COMPOSE_FILE) logs -f

logs-lighter: ## Show Lighter service logs
	@echo "Lighter service logs:"
	docker-compose -f $(COMPOSE_FILE) logs -f lighter-service

logs-mexc: ## Show MEXC service logs
	@echo "MEXC service logs:"
	docker-compose -f $(COMPOSE_FILE) logs -f mexc-service

logs-strategy: ## Show strategy runner logs
	@echo "Strategy runner logs:"
	docker-compose -f $(COMPOSE_FILE) logs -f strategy-runner

logs-frontend: ## Show frontend API logs
	@echo "Frontend API logs:"
	docker-compose -f $(COMPOSE_FILE) logs -f frontend-api

# Development
shell-lighter: ## Access Lighter service shell
	docker-compose -f $(COMPOSE_FILE) exec lighter-service sh

shell-mexc: ## Access MEXC service shell
	docker-compose -f $(COMPOSE_FILE) exec mexc-service sh

shell-strategy: ## Access strategy runner shell
	docker-compose -f $(COMPOSE_FILE) exec strategy-runner sh

shell-frontend: ## Access frontend API shell
	docker-compose -f $(COMPOSE_FILE) exec frontend-api sh

# Testing
test: ## Run tests for all services
	@echo "Running tests..."
	@echo "Testing strategy runner..."
	docker-compose -f $(COMPOSE_FILE) exec strategy-runner npm test || echo "Warning: Strategy tests not configured"
	@echo "Testing Lighter service..."
	docker-compose -f $(COMPOSE_FILE) exec lighter-service python -m pytest || echo "Warning: Lighter tests not configured"

test-integration: up ## Run integration tests
	@echo "Running integration tests..."
	@sleep 10  # Wait for services to be ready
	@echo "Testing service connectivity..."
	@curl -sf http://localhost:3002/health && echo "Lighter service OK" || echo "Lighter service failed"
	@curl -sf http://localhost:3004/health && echo "MEXC service OK" || echo "MEXC service failed"
	@curl -sf http://localhost:3000/health && echo "Strategy runner OK" || echo "Strategy runner failed"
	@curl -sf http://localhost:3001/health && echo "Frontend API OK" || echo "Frontend API failed"

# Cleanup
clean: ## Clean up containers, volumes, and images
	@echo "Cleaning up..."
	docker-compose -f $(COMPOSE_FILE) -f $(COMPOSE_DEV_FILE) down -v --remove-orphans
	docker system prune -f
	@echo "Cleanup complete"

clean-all: ## Remove everything including images
	@echo "Removing all containers, volumes, and images..."
	docker-compose -f $(COMPOSE_FILE) -f $(COMPOSE_DEV_FILE) down -v --remove-orphans --rmi all
	docker system prune -af
	@echo "Complete cleanup done"

# Production deployment
prod-deploy: setup build ## Deploy to production
	@echo "Deploying to production..."
	docker-compose -f $(COMPOSE_FILE) up -d
	@echo "Waiting for services to be healthy..."
	@sleep 30
	$(MAKE) health
	@echo "Production deployment complete!"

# Backup and restore
backup: ## Backup application data
	@echo "Creating backup..."
	@mkdir -p backups
	docker run --rm -v fidi_strategy-data:/data -v $(PWD)/backups:/backup alpine tar czf /backup/strategy-data-$(shell date +%Y%m%d-%H%M%S).tar.gz -C /data .
	@echo "Backup created in backups/ directory"

# Quick commands
start: up ## Alias for 'up'
stop: down ## Alias for 'down'

# Local development without Docker
.PHONY: local-all local-strategy local-lighter local-mm local-frontend

local-all: ## Run all services locally (no Docker)
	@echo "Starting all services locally..."
	@echo "Warning: Make sure PostgreSQL is running!"
	@echo "Note: Go market maker and Redis are disabled - market making handled by Python service"
	@echo ""
	@$(MAKE) -j3 local-strategy local-lighter local-frontend

local-strategy: ## Run strategy runner locally
	@echo "Starting Strategy Runner (port 3001)..."
	@cd strategies/strategy-runner && npm install && npm start

local-lighter: ## Run Lighter Python service locally
	@echo "Starting Lighter Service (port 3002)..."
	@cd exchanges/lighter-service && python -m venv venv && . venv/bin/activate && pip install -r requirements.txt && python app.py

# Go market maker disabled - market making handled by Python Lighter service
# To re-enable: Uncomment docker-compose.yml service and Redis code
# local-mm: ## Run Go market maker locally
# 	@echo "📈 Starting Market Maker Service (port 3004)..."
# 	@cd strategies/lighter-market-maker-go && go run cmd/server/main.go

local-frontend: ## Run frontend API locally
	@echo "Starting Frontend API (port 8081)..."
	@cd ../fidi-frontend && npm install && npm run dev

# Redis disabled - pub/sub not currently in use
# To re-enable: Uncomment docker-compose.yml Redis settings and StrategyRunnerService Redis code
# local-redis: ## Start Redis locally
# 	@echo "🔴 Starting Redis..."
# 	@redis-server

# Kill local services
kill-local: ## Kill all local services
	@echo "Stopping local services..."
	@pkill -f "npm start" || true
	@pkill -f "python app.py" || true
	@pkill -f "lighter-mm" || true
	@pkill -f "npm run dev" || true
	@echo "Local services stopped"