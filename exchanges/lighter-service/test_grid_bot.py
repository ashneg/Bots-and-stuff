#!/usr/bin/env python3
"""
Test script for grid trading bot with enhanced order tracking
"""

import asyncio
import logging
from decimal import Decimal
from datetime import datetime
import json

# Add the src directory to Python path
import sys
sys.path.append('./src')

from src.client import LighterClientManager
from src.orders import OrderManager
from src.grid_trading_manager import GridTradingManager

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
)

async def test_grid_bot():
    """Test the grid trading bot functionality"""
    
    # Initialize the client manager
    client_manager = LighterClientManager()
    
    # Initialize order manager
    order_manager = OrderManager(client_manager)
    
    # Initialize grid trading manager
    grid_manager = GridTradingManager(client_manager, order_manager)
    
    # Grid parameters
    strategy_id = f"test_grid_{int(datetime.utcnow().timestamp())}"
    symbol = "BTC-PERP"
    lower_price = 199.0
    upper_price = 201.0
    grid_levels = 20  # Maintain exactly 20 orders
    total_liquidity = 1000.0  # $1000 total liquidity
    
    print(f"\n{'='*60}")
    print(f"Testing Grid Bot - {strategy_id}")
    print(f"{'='*60}")
    print(f"Symbol: {symbol}")
    print(f"Range: ${lower_price} - ${upper_price}")
    print(f"Grid Levels: {grid_levels}")
    print(f"Total Liquidity: ${total_liquidity}")
    print(f"{'='*60}\n")
    
    # Create the grid
    print("Creating grid...")
    result = await grid_manager.create_grid(
        strategy_id=strategy_id,
        symbol=symbol,
        lower_price=lower_price,
        upper_price=upper_price,
        grid_levels=grid_levels,
        total_liquidity=total_liquidity
    )
    
    if result['success']:
        print(f" Grid created successfully!")
        print(f"   - Placed orders: {result['placed_orders']}")
        print(f"   - Failed orders: {result['failed_orders']}")
        print(f"   - Market ID: {result['market_id']}")
        
        # Show sample orders
        if result.get('orders'):
            print("\nSample orders (first 5):")
            for order in result['orders'][:5]:
                print(f"   - {order['side'].upper()} {order['size']} @ ${order['price']} (ID: {order['orderId']})")
    else:
        print(f" Failed to create grid: {result['error']}")
        return
    
    # Get grid status
    print("\nChecking grid status...")
    status = grid_manager.get_grid_status(strategy_id)
    if status['success']:
        print(f"Grid Status:")
        print(f"   - Total orders: {status['total_orders']}")
        print(f"   - Active orders: {status['active_orders']}")
        print(f"   - WebSocket connected: {status['websocket_connected']}")
        print(f"   - Monitoring active: {status['monitoring']}")
    
    # Monitor for trades
    print("\n" + "="*60)
    print("MONITORING TRADES - Grid bot will maintain exactly 20 orders")
    print("When an order executes, it will place the opposite order at the same price")
    print("Press Ctrl+C to stop monitoring")
    print("="*60 + "\n")
    
    try:
        # Keep the script running to monitor trades
        while True:
            await asyncio.sleep(30)
            
            # Periodically check grid status
            status = grid_manager.get_grid_status(strategy_id)
            if status['success']:
                print(f"\n[{datetime.utcnow().strftime('%H:%M:%S')}] Grid Status Update:")
                print(f"   - Active orders: {status['active_orders']}")
                print(f"   - WebSocket connected: {status['websocket_connected']}")
                
                # Check if we need to reconnect
                if not status['websocket_connected']:
                    print("    WebSocket disconnected, will reconnect...")
            
    except KeyboardInterrupt:
        print("\n\nStopping grid bot...")
        
        # Stop the grid
        stop_result = await grid_manager.stop_grid(strategy_id)
        if stop_result['success']:
            print(f" Grid stopped successfully")
            print(f"   - Cancelled orders: {stop_result['cancelled_orders']}")
            print(f"   - Failed cancellations: {stop_result['failed_cancellations']}")
        else:
            print(f" Failed to stop grid: {stop_result['error']}")

if __name__ == "__main__":
    # Run the test
    asyncio.run(test_grid_bot())