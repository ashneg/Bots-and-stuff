#!/bin/bash

# Fidi Finance - Start All Services Script
# This script starts all Docker services and the frontend

set -e  # Exit on any error

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# Script directory
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

echo -e "${BLUE}Starting Fidi Finance Services...${NC}"
echo ""

# Function to check if command exists
command_exists() {
    command -v "$1" >/dev/null 2>&1
}

# Function to check if port is in use
port_in_use() {
    lsof -i :"$1" >/dev/null 2>&1
}

# Function to wait for service to be ready
wait_for_service() {
    local url=$1
    local service_name=$2
    local max_attempts=30
    local attempt=1
    
    echo -e "${YELLOW}Waiting for $service_name to be ready...${NC}"
    
    while [ $attempt -le $max_attempts ]; do
        if curl -s "$url" >/dev/null 2>&1; then
            echo -e "${GREEN}$service_name is ready!${NC}"
            return 0
        fi
        
        if [ $attempt -eq $max_attempts ]; then
            echo -e "${RED}$service_name failed to start after $max_attempts attempts${NC}"
            return 1
        fi
        
        echo -e "${YELLOW}   Attempt $attempt/$max_attempts - waiting...${NC}"
        sleep 2
        ((attempt++))
    done
}

# Function to cleanup on exit
cleanup() {
    echo ""
    echo -e "${YELLOW}Cleaning up...${NC}"
    
    # Kill background processes
    jobs -p | xargs -r kill 2>/dev/null || true
    
    echo -e "${GREEN}Cleanup completed${NC}"
}

# Trap cleanup on script exit
trap cleanup EXIT INT TERM

# Check prerequisites
echo -e "${BLUE}Checking prerequisites...${NC}"

if ! command_exists docker; then
    echo -e "${RED}Docker is not installed. Please install Docker first.${NC}"
    exit 1
fi

if ! command_exists docker-compose; then
    echo -e "${RED}Docker Compose is not installed. Please install Docker Compose first.${NC}"
    exit 1
fi

if ! command_exists node; then
    echo -e "${RED}Node.js is not installed. Please install Node.js >= 18.0.0 first.${NC}"
    exit 1
fi

if ! command_exists npm; then
    echo -e "${RED}npm is not installed. Please install npm first.${NC}"
    exit 1
fi

echo -e "${GREEN}All prerequisites satisfied${NC}"
echo ""

# Check for port conflicts
echo -e "${BLUE}Checking for port conflicts...${NC}"

PORTS_TO_CHECK=(3000 3001 5432 8000 8001)
CONFLICTS=false

for port in "${PORTS_TO_CHECK[@]}"; do
    if port_in_use "$port"; then
        echo -e "${YELLOW}Warning: Port $port is already in use${NC}"
        CONFLICTS=true
    fi
done

if [ "$CONFLICTS" = true ]; then
    echo ""
    echo -e "${YELLOW}Warning: Some ports are in use. Services may fail to start.${NC}"
    echo -e "${YELLOW}   You can stop existing services or the script will attempt to continue.${NC}"
    echo ""
    read -p "Do you want to continue anyway? (y/N): " -n 1 -r
    echo
    if [[ ! $REPLY =~ ^[Yy]$ ]]; then
        echo -e "${RED}Aborted by user${NC}"
        exit 1
    fi
fi

echo ""

# Step 1: Start Docker services
echo -e "${BLUE}Starting Docker services...${NC}"

# Check if docker-compose.dev.yml exists for development mode
if [ -f "docker-compose.dev.yml" ]; then
    echo -e "${YELLOW}Using development configuration${NC}"
    docker-compose -f docker-compose.yml -f docker-compose.dev.yml up -d
else
    echo -e "${YELLOW}Using production configuration${NC}"
    docker-compose up -d
fi

if [ $? -ne 0 ]; then
    echo -e "${RED}Failed to start Docker services${NC}"
    exit 1
fi

echo -e "${GREEN}Docker services started${NC}"
echo ""

# Step 2: Wait for backend services to be ready
echo -e "${BLUE}Waiting for backend services...${NC}"

# Wait for strategy runner
wait_for_service "http://localhost:3000/health" "Strategy Runner" || {
    echo -e "${RED}Strategy Runner failed to start${NC}"
    exit 1
}

# Wait for frontend API
wait_for_service "http://localhost:3001/health" "Frontend API" || {
    echo -e "${RED}Frontend API failed to start${NC}"
    exit 1
}

echo ""

# Step 3: Install frontend dependencies if needed
echo -e "${BLUE}Checking frontend dependencies...${NC}"

if [ ! -d "frontend/node_modules" ] && [ -f "frontend/package.json" ]; then
    echo -e "${YELLOW}Installing frontend dependencies...${NC}"
    cd frontend
    npm install
    cd ..
    echo -e "${GREEN}Frontend dependencies installed${NC}"
elif [ -f "frontend/package.json" ]; then
    echo -e "${GREEN}Frontend dependencies already installed${NC}"
else
    echo -e "${YELLOW}Warning: No frontend directory found, skipping frontend setup${NC}"
fi

echo ""

# Step 4: Start frontend development server (if exists)
if [ -f "frontend/package.json" ]; then
    echo -e "${BLUE}Starting frontend development server...${NC}"
    
    cd frontend
    
    # Check if we have a dev script
    if npm run | grep -q "dev"; then
        echo -e "${YELLOW}Starting frontend in development mode...${NC}"
        npm run dev &
        FRONTEND_PID=$!
    elif npm run | grep -q "start"; then
        echo -e "${YELLOW}Starting frontend...${NC}"
        npm run start &
        FRONTEND_PID=$!
    else
        echo -e "${YELLOW}Warning: No dev or start script found in frontend package.json${NC}"
    fi
    
    cd ..
    
    if [ ! -z "$FRONTEND_PID" ]; then
        # Wait a bit for frontend to start
        sleep 5
        
        # Check if frontend is running (assuming it runs on port 3000 or 5173)
        if port_in_use 5173; then
            echo -e "${GREEN}Frontend started on http://localhost:5173${NC}"
        elif port_in_use 3000; then
            echo -e "${GREEN}Frontend started on http://localhost:3000${NC}"
        else
            echo -e "${YELLOW}Warning: Frontend may still be starting...${NC}"
        fi
    fi
else
    echo -e "${YELLOW}Warning: No frontend found, skipping frontend startup${NC}"
fi

echo ""

# Step 5: Display status and URLs
echo -e "${GREEN}All services started successfully!${NC}"
echo ""
echo -e "${BLUE}Service Status:${NC}"
echo -e "  • Strategy Runner API: ${GREEN}http://localhost:3000${NC}"
echo -e "  • Frontend API:        ${GREEN}http://localhost:3001${NC}"
echo -e "  • Lighter Service:     ${GREEN}http://localhost:8000${NC} (if configured)"
echo -e "  • MEXC Service:        ${GREEN}http://localhost:8001${NC} (if configured)"

if [ -f "frontend/package.json" ]; then
    echo -e "  • Frontend App:        ${GREEN}http://localhost:5173${NC} or ${GREEN}http://localhost:3000${NC}"
fi

echo ""
echo -e "${BLUE}Quick Health Checks:${NC}"

# Test strategy runner
if curl -s http://localhost:3000/health >/dev/null; then
    echo -e "  • Strategy Runner:     ${GREEN}Healthy${NC}"
else
    echo -e "  • Strategy Runner:     ${RED}Not responding${NC}"
fi

# Test frontend API
if curl -s http://localhost:3001/health >/dev/null; then
    echo -e "  • Frontend API:        ${GREEN}Healthy${NC}"
else
    echo -e "  • Frontend API:        ${RED}Not responding${NC}"
fi

echo ""
echo -e "${BLUE}Useful Commands:${NC}"
echo -e "  • View logs:           ${YELLOW}docker-compose logs -f${NC}"
echo -e "  • Stop all services:   ${YELLOW}docker-compose down${NC}"
echo -e "  • Restart services:    ${YELLOW}docker-compose restart${NC}"
echo -e "  • View running containers: ${YELLOW}docker-compose ps${NC}"

echo ""
echo -e "${BLUE}Test Strategy Creation:${NC}"
echo -e "${YELLOW}curl -X POST http://localhost:3001/api/strategies \\${NC}"
echo -e "${YELLOW}  -H \"Content-Type: application/json\" \\${NC}"
echo -e "${YELLOW}  -d '{${NC}"
echo -e "${YELLOW}    \"strategyType\": \"delta-neutral\",${NC}"
echo -e "${YELLOW}    \"name\": \"Test Strategy\",${NC}"
echo -e "${YELLOW}    \"originalAsset\": \"SOL\",${NC}"
echo -e "${YELLOW}    \"originalAmount\": 2.0,${NC}"
echo -e "${YELLOW}    \"pair\": \"SOL/USDC\",${NC}"
echo -e "${YELLOW}    \"targetQuoteAsset\": \"USDC\",${NC}"
echo -e "${YELLOW}    \"lighterInstrument\": \"SOL-PERP\",${NC}"
echo -e "${YELLOW}    \"rangePercent\": 5${NC}"
echo -e "${YELLOW}  }'${NC}"

echo ""
echo -e "${GREEN}Fidi Finance is ready to go!${NC}"
echo ""

# Keep the script running to maintain frontend process
if [ ! -z "$FRONTEND_PID" ]; then
    echo -e "${BLUE}Press Ctrl+C to stop all services${NC}"
    echo ""
    
    # Wait for frontend process or user interrupt
    wait $FRONTEND_PID 2>/dev/null || true
fi