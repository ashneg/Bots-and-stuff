#!/usr/bin/env python3
"""
Test order tracking and replacement logic for grid bot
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
from src.grid_trading_manager import GridTradingManager

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
)

async def test_order_tracking():
    """Test order tracking with a small grid"""
    
    # Initialize managers
    client_manager = LighterClientManager()
    order_manager = OrderManager(client_manager)
    grid_manager = GridTradingManager(client_manager, order_manager)
    
    # Get our account ID
    our_account_id = client_manager.config.account_index
    print(f"\n{'='*60}")
    print(f"Order Tracking Test")
    print(f"{'='*60}")
    print(f"Account ID: {our_account_id}")
    
    # First, let's check current market price
    print("\nChecking current market price...")
    
    try:
        # Get order book
        order_api = client_manager.get_order_api()
        order_book = await order_api.order_book_details(
            market_id=2,  # BTC-PERP
            limit=1
        )
        
        if order_book and order_book.order_book_detail:
            detail = order_book.order_book_detail
            if detail.bids and detail.asks:
                best_bid = float(detail.bids[0].price)
                best_ask = float(detail.asks[0].price)
                mid_price = (best_bid + best_ask) / 2
                spread = best_ask - best_bid
                
                print(f"Current Market:")
                print(f"   - Best Bid: ${best_bid}")
                print(f"   - Best Ask: ${best_ask}")
                print(f"   - Mid Price: ${mid_price:.2f}")
                print(f"   - Spread: ${spread:.3f}")
                
                # Create a small test grid around current price
                # Make it wider to avoid immediate fills
                lower_price = mid_price - 2.0
                upper_price = mid_price + 2.0
            else:
                print(" No order book data available")
                return
        else:
            print(" Failed to get order book")
            return
            
    except Exception as e:
        print(f" Error getting market price: {e}")
        return
    
    # Create a small grid for testing
    strategy_id = f"test_tracking_{int(datetime.utcnow().timestamp())}"
    grid_levels = 10  # Small grid for testing
    total_liquidity = 100.0  # Small amount for testing
    
    print(f"\nCreating test grid:")
    print(f"   - Strategy: {strategy_id}")
    print(f"   - Range: ${lower_price:.2f} - ${upper_price:.2f}")
    print(f"   - Levels: {grid_levels}")
    print(f"   - Liquidity: ${total_liquidity}")
    
    # Create grid
    result = await grid_manager.create_grid(
        strategy_id=strategy_id,
        symbol="BTC-PERP",
        lower_price=lower_price,
        upper_price=upper_price,
        grid_levels=grid_levels,
        total_liquidity=total_liquidity
    )
    
    if not result['success']:
        print(f" Failed to create grid: {result['error']}")
        return
    
    print(f"\n Grid created with {result['placed_orders']} orders")
    
    # Show grid orders
    print("\nGrid Orders:")
    grid_orders = grid_manager.grid_orders.get(strategy_id, [])
    buy_orders = [o for o in grid_orders if o['side'] == 'buy']
    sell_orders = [o for o in grid_orders if o['side'] == 'sell']
    
    print(f"\nBuy Orders ({len(buy_orders)}):")
    for order in sorted(buy_orders, key=lambda x: float(x['price']), reverse=True)[:3]:
        print(f"   - {order['size']} @ ${order['price']} (ID: {order.get('client_order_id', order['orderId'])})")
    if len(buy_orders) > 3:
        print(f"   ... and {len(buy_orders) - 3} more")
    
    print(f"\nSell Orders ({len(sell_orders)}):")
    for order in sorted(sell_orders, key=lambda x: float(x['price']))[:3]:
        print(f"   - {order['size']} @ ${order['price']} (ID: {order.get('client_order_id', order['orderId'])})")
    if len(sell_orders) > 3:
        print(f"   ... and {len(sell_orders) - 3} more")
    
    # Monitor for a short time
    print("\n" + "="*60)
    print("MONITORING ORDER EXECUTIONS")
    print("The bot will automatically replace any executed orders")
    print("Press Ctrl+C to stop")
    print("="*60 + "\n")
    
    try:
        start_time = datetime.utcnow()
        check_interval = 15  # Check every 15 seconds
        
        while True:
            await asyncio.sleep(check_interval)
            
            # Get updated status
            status = grid_manager.get_grid_status(strategy_id)
            if status['success']:
                elapsed = (datetime.utcnow() - start_time).total_seconds()
                print(f"\n[+{int(elapsed)}s] Status Update:")
                print(f"   - Active orders: {status['active_orders']} / {grid_levels}")
                print(f"   - WebSocket: {'Connected' if status['websocket_connected'] else 'Disconnected'}")
                
                # Check if any orders were filled
                current_orders = grid_manager.grid_orders.get(strategy_id, [])
                filled_orders = [o for o in current_orders if o.get('status') == 'filled']
                if filled_orders:
                    print(f"   - Filled orders: {len(filled_orders)}")
                    for order in filled_orders[-3:]:  # Show last 3
                        print(f"      {order['side'].upper()} @ ${order['price']}")
                
                # Show replacement orders
                replacement_orders = [o for o in current_orders if 'replace' in o.get('client_order_id', '')]
                if replacement_orders:
                    print(f"   - Replacement orders: {len(replacement_orders)}")
                    for order in replacement_orders[-3:]:  # Show last 3
                        print(f"      {order['side'].upper()} @ ${order['price']} (Status: {order.get('status', 'pending')})")
                
    except KeyboardInterrupt:
        print("\n\nStopping test...")
        
        # Stop grid
        stop_result = await grid_manager.stop_grid(strategy_id)
        if stop_result['success']:
            print(f" Grid stopped")
            print(f"   - Cancelled: {stop_result['cancelled_orders']} orders")
        
        # Summary
        print(f"\n{'='*60}")
        print("TEST SUMMARY")
        print(f"{'='*60}")
        
        final_orders = grid_manager.grid_orders.get(strategy_id, [])
        filled = [o for o in final_orders if o.get('status') == 'filled']
        replacements = [o for o in final_orders if 'replace' in o.get('client_order_id', '')]
        
        print(f"Total orders placed: {len(final_orders)}")
        print(f"Orders filled: {len(filled)}")
        print(f"Replacement orders: {len(replacements)}")
        
        if filled:
            print("\nFilled Orders:")
            for order in filled:
                print(f"   - {order['side'].upper()} {order['size']} @ ${order['price']}")

if __name__ == "__main__":
    asyncio.run(test_order_tracking())