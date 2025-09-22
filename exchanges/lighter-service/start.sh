#!/bin/bash

# Install dependencies if not already installed
if [ ! -d "venv" ]; then
    echo "Creating virtual environment..."
    python3 -m venv venv
fi

# Activate virtual environment
source venv/bin/activate

# Install requirements
echo "Installing dependencies..."
pip install -r requirements.txt

# Kill any existing service on port 3002
echo "Checking for existing service on port 3002..."
if lsof -Pi :3002 -sTCP:LISTEN -t >/dev/null ; then
    echo "Killing existing service on port 3002..."
    kill -9 $(lsof -Pi :3002 -sTCP:LISTEN -t)
    sleep 2
fi

# Start the service using the new modular main.py
echo "Starting Lighter service..."
nohup python main.py > service.log 2>&1 &

echo "Service started! Check service.log for details"
echo "Service should be available at: http://localhost:3002"