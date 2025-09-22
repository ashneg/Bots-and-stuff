#!/usr/bin/env python3
"""
Test script for Grid Trading Bot V2 with proper grid logic
"""

import asyncio
import logging
from datetime import datetime
import json

# Add the src directory to Python path
import sys
sys.path.append('./src')

from src.client import LighterClientManager
from src.orders import OrderManager
from src.grid_trading_manager_v2 import GridTradingManagerV2

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
)

async def test_grid_v2():
    """Test the grid trading bot V2 functionality"""
    
    # Initialize configuration and logger
    from src.config import LighterConfig
    from src.logger import LighterLogger
    
    config = LighterConfig()
    logger_manager = LighterLogger(
        log_level=config.log_level,
        log_to_file=config.log_to_file,
        service_name='test_grid_v2'
    )
    
    # Initialize the client manager
    client_manager = LighterClientManager(config, logger_manager)
    
    # Initialize clients
    await client_manager.initialize()
    
    # Initialize order manager  
    order_manager = OrderManager(client_manager, config, logger_manager)
    
    # Initialize grid trading manager V2
    grid_manager = GridTradingManagerV2(client_manager, order_manager)
    
    # Get current market price first
    print("\n" + "="*80)
    print("Grid Trading Bot V2 - Proper Grid Implementation")
    print("="*80)
    
    print("\nChecking current market price...")
    
    try:
        # Get order book for BTC-PERP
        order_api = client_manager.get_order_api()
        order_book = await order_api.order_book_details(market_id=2)
        
        # Debug: print what we got
        print(f"DEBUG: order_book type: {type(order_book)}")
        if order_book:
            # Try to access order_book_details property
            try:
                if hasattr(order_book, 'order_book_details'):
                    details = order_book.order_book_details
                    print(f"DEBUG: order_book.order_book_details type: {type(details)}")
                    if details:
                        print(f"DEBUG: First item in details: {details[0] if isinstance(details, list) else details}")
            except Exception as e:
                print(f"DEBUG: Error accessing order_book_details: {e}")
        
        # The response itself IS the order book details
        if order_book and hasattr(order_book, 'bids') and hasattr(order_book, 'asks') and order_book.bids and order_book.asks:
            best_bid = float(order_book.bids[0].price)
            best_ask = float(order_book.asks[0].price)
            mid_price = (best_bid + best_ask) / 2
            spread = best_ask - best_bid
            
            print(f"\nCurrent Market State:")
            print(f"   Best Bid: ${best_bid}")
            print(f"   Best Ask: ${best_ask}")
            print(f"   Mid Price: ${mid_price:.2f}")
            print(f"   Spread: ${spread:.3f}")
            else:
                print(" No bids/asks in order book detail")
                return
        elif order_book and hasattr(order_book, 'bids') and hasattr(order_book, 'asks'):
            # The order_book IS the details directly
            if order_book.bids and order_book.asks:
                best_bid = float(order_book.bids[0].price)
                best_ask = float(order_book.asks[0].price)
                mid_price = (best_bid + best_ask) / 2
                spread = best_ask - best_bid
                
                print(f"\nCurrent Market State:")
                print(f"   Best Bid: ${best_bid}")
                print(f"   Best Ask: ${best_ask}")
                print(f"   Mid Price: ${mid_price:.2f}")
                print(f"   Spread: ${spread:.3f}")
            else:
                print(" No bids/asks in order book")
                return
        else:
            print(" Failed to get order book - unexpected structure")
            return
            
    except Exception as e:
        print(f" Error getting market price: {e}")
        return
    
    # Grid parameters
    strategy_id = f"grid_v2_{int(datetime.utcnow().timestamp())}"
    symbol = "BTC-PERP"
    
    # Set grid range around current price
    price_buffer = 5.0  # $5 buffer
    lower_price = mid_price - price_buffer
    upper_price = mid_price + price_buffer
    grid_levels = 11  # Odd number for better visualization
    total_liquidity = 1000.0  # $1000 total liquidity
    
    print(f"\n{'='*60}")
    print(f"Grid Configuration")
    print(f"{'='*60}")
    print(f"Strategy ID: {strategy_id}")
    print(f"Symbol: {symbol}")
    print(f"Range: ${lower_price:.2f} - ${upper_price:.2f}")
    print(f"Grid Levels: {grid_levels}")
    print(f"Total Liquidity: ${total_liquidity}")
    print(f"Max Open Orders: {grid_levels - 1}")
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
        print(f"\n Grid created successfully!")
        print(f"   - Grid levels: {result['grid_levels']}")
        print(f"   - Max open orders: {result['max_open_orders']}")
        print(f"   - Placed orders: {result['placed_orders']}")
        print(f"   - Failed orders: {result['failed_orders']}")
        print(f"   - Market ID: {result['market_id']}")
        
        # Show initial position
        if result['initial_position']['side']:
            print(f"\n Initial Position:")
            print(f"   - Side: {result['initial_position']['side'].upper()}")
            print(f"   - Size: {result['initial_position']['size']:.4f} units")
            print(f"   - Bins below current: {result['initial_position']['bins_below']}")
            print(f"   - Bins above current: {result['initial_position']['bins_above']}")
        
        # Get and display grid hashmap
        hashmap_result = grid_manager.get_grid_hashmap(strategy_id)
        if hashmap_result['success']:
            print(f"\n Grid Levels Hashmap:")
            print(f"{'Level':>5} | {'Price':>10} | {'Side':>6} | {'Status':>10}")
            print("-" * 40)
            
            grid_levels_data = hashmap_result['grid_levels']
            for price, info in sorted(grid_levels_data.items()):
                level = info['level_index']
                side = info['side'] or '---'
                status = info['status']
                print(f"{level:5d} | ${price:9.2f} | {side:6s} | {status:10s}")
        
        # Show sample orders
        if result.get('orders'):
            print("\n Sample Orders (first 5):")
            for order in result['orders'][:5]:
                print(f"   - {order['side'].upper()} {order['size']:.4f} @ ${order['price']} "
                      f"(Interval {order.get('interval_index', 'N/A')})")
    else:
        print(f"\n Failed to create grid: {result['error']}")
        return
    
    # Get grid status
    print("\n" + "="*60)
    print("Grid Status")
    print("="*60)
    
    status = grid_manager.get_grid_status(strategy_id)
    if status['success']:
        print(f"Strategy: {status['strategy_id']}")
        print(f"Grid Levels: {status['grid_levels']}")
        print(f"Active Orders: {status['active_orders']}/{status['max_orders']}")
        print(f"WebSocket: {'Connected' if status['websocket_connected'] else 'Disconnected'}")
        print(f"Monitoring: {'Active' if status['monitoring'] else 'Inactive'}")
    
    # Monitor for trades
    print("\n" + "="*80)
    print("MONITORING TRADES")
    print("Grid bot will maintain exactly N-1 orders for N grid levels")
    print("When an order executes, it will be replaced at the same interval")
    print("Press Ctrl+C to stop monitoring")
    print("="*80 + "\n")
    
    try:
        # Keep the script running to monitor trades
        start_time = datetime.utcnow()
        check_interval = 30
        
        while True:
            await asyncio.sleep(check_interval)
            
            # Periodically check grid status
            elapsed = (datetime.utcnow() - start_time).total_seconds()
            status = grid_manager.get_grid_status(strategy_id)
            
            if status['success']:
                print(f"\n[+{int(elapsed)}s] Grid Status Update:")
                print(f"   - Active orders: {status['active_orders']}/{status['max_orders']}")
                print(f"   - WebSocket: {'Connected' if status['websocket_connected'] else 'Disconnected'}")
                
                # Show some active orders
                if status.get('order_details'):
                    print(f"   - Sample active orders:")
                    for order in status['order_details'][:3]:
                        print(f"      {order['side'].upper()} @ ${order.get('interval_price', order['price'])}")
                
                # Check if grid is maintaining proper order count
                if status['active_orders'] < status['max_orders']:
                    print(f"    Grid has fewer orders than expected!")
                elif status['active_orders'] > status['max_orders']:
                    print(f"    Grid has more orders than expected!")
                else:
                    print(f"    Grid maintaining correct order count")
            
    except KeyboardInterrupt:
        print("\n\nStopping grid bot...")
        
        # Stop the grid
        stop_result = await grid_manager.stop_grid(strategy_id)
        if stop_result['success']:
            print(f"\n Grid stopped successfully")
            print(f"   - Cancelled orders: {stop_result['cancelled_orders']}")
            print(f"   - Failed cancellations: {stop_result['failed_cancellations']}")
        else:
            print(f"\n Failed to stop grid: {stop_result['error']}")
        
        # Final summary
        print(f"\n{'='*60}")
        print("FINAL SUMMARY")
        print(f"{'='*60}")
        
        final_status = grid_manager.get_grid_status(strategy_id)
        if final_status['success']:
            runtime = (datetime.utcnow() - datetime.fromisoformat(
                final_status['config']['created_at'].replace('Z', '+00:00')
            )).total_seconds()
            
            print(f"Total runtime: {int(runtime)}s")
            print(f"Grid levels: {final_status['grid_levels']}")
            print(f"Final active orders: {final_status['active_orders']}")

if __name__ == "__main__":
    # Run the test
    asyncio.run(test_grid_v2())