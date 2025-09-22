#!/usr/bin/env python3
"""
Simple test script for Grid Trading Bot V2
"""

import asyncio
import json

# Add the src directory to Python path
import sys
sys.path.append('./src')

from src.config import LighterConfig
from src.logger import LighterLogger
from src.client import LighterClientManager

async def test_create_grid():
    """Test creating a grid with V2 logic"""
    
    # Initialize configuration and logger
    config = LighterConfig()
    logger_manager = LighterLogger(
        log_level=config.log_level,
        log_to_file=config.log_to_file,
        service_name='test_grid_v2'
    )
    logger = logger_manager.get_logger()
    
    # Initialize the client manager
    client_manager = LighterClientManager(config, logger_manager)
    await client_manager.initialize()
    
    # Test the market maker endpoint with V2
    import aiohttp
    
    # First get current market price for BTC-PERP
    async with aiohttp.ClientSession() as session:
        # Get order book  
        async with session.get('http://localhost:3002/orderbook/SOL') as resp:
            if resp.status == 200:
                data = await resp.json()
                if data['success'] and data['bids'] and data['asks']:
                    best_bid = data['bids'][0]['price']
                    best_ask = data['asks'][0]['price']
                    mid_price = (best_bid + best_ask) / 2
                    
                    print(f"\nCurrent Market State:")
                    print(f"   Best Bid: ${best_bid}")
                    print(f"   Best Ask: ${best_ask}")
                    print(f"   Mid Price: ${mid_price:.2f}")
                    print(f"   Spread: ${best_ask - best_bid:.3f}")
                else:
                    print(" Failed to get order book")
                    return
            else:
                print(f" Error getting order book: {resp.status}")
                return
        
        # Create grid parameters
        strategy_id = f"grid_v2_test_{int(asyncio.get_event_loop().time())}"
        lower_price = mid_price - 5.0
        upper_price = mid_price + 5.0
        grid_levels = 11
        total_liquidity = 1000.0
        
        print(f"\n{'='*60}")
        print(f"Creating Grid V2")
        print(f"{'='*60}")
        print(f"Strategy ID: {strategy_id}")
        print(f"Symbol: SOL")
        print(f"Range: ${lower_price:.2f} - ${upper_price:.2f}")
        print(f"Grid Levels: {grid_levels}")
        print(f"Total Liquidity: ${total_liquidity}")
        print(f"Max Open Orders: {grid_levels - 1}")
        
        # Create the grid with V2
        payload = {
            'strategyId': strategy_id,
            'symbol': 'SOL',
            'lowerPrice': lower_price,
            'upperPrice': upper_price,
            'liquidity': total_liquidity,
            'bins': grid_levels,
            'marketMakingType': 'grid',
            'gridVersion': 'v2'  # Use V2!
        }
        
        async with session.post('http://localhost:3002/market-maker/create', json=payload) as resp:
            if resp.status == 200:
                data = await resp.json()
                if data['success']:
                    print(f"\n Grid V2 created successfully!")
                    print(f"Placed orders: {data.get('placed_orders', 0)}")
                    print(f"Failed orders: {data.get('failed_orders', 0)}")
                    print(f"Max open orders: {data.get('max_open_orders', 0)}")
                    
                    if data.get('initial_position'):
                        pos = data['initial_position']
                        if pos.get('side'):
                            print(f"\n Initial Position:")
                            print(f"  Side: {pos['side'].upper()}")
                            print(f"  Size: {pos['size']:.4f} units")
                            print(f"  Bins below current: {pos['bins_below']}")
                            print(f"  Bins above current: {pos['bins_above']}")
                    
                    # Get grid status
                    await asyncio.sleep(2)  # Wait a moment
                    
                    async with session.get(f'http://localhost:3002/grid/{strategy_id}/status?version=v2') as status_resp:
                        if status_resp.status == 200:
                            status_data = await status_resp.json()
                            if status_data['success']:
                                print(f"\n Grid Status:")
                                print(f"  Active orders: {status_data['active_orders']}/{status_data['max_orders']}")
                                print(f"  WebSocket: {'Connected' if status_data['websocket_connected'] else 'Disconnected'}")
                                print(f"  Monitoring: {'Active' if status_data['monitoring'] else 'Inactive'}")
                    
                    # Get hashmap
                    async with session.get(f'http://localhost:3002/grid/{strategy_id}/hashmap') as hashmap_resp:
                        if hashmap_resp.status == 200:
                            hashmap_data = await hashmap_resp.json()
                            if hashmap_data['success']:
                                print(f"\n Grid Levels Hashmap (sample):")
                                print(f"{'Level':>5} | {'Price':>10} | {'Side':>6} | {'Status':>10}")
                                print("-" * 40)
                                
                                # Show first few levels
                                levels = hashmap_data['grid_levels']
                                for i, (price, info) in enumerate(list(levels.items())[:5]):
                                    print(f"{info['level_index']:5d} | ${float(price):9.2f} | {info['side'] or '---':6s} | {info['status']:10s}")
                                print("... and more")
                    
                    print(f"\n Grid V2 test completed successfully!")
                    print(f"Strategy ID: {strategy_id}")
                    
                    # Wait before stopping
                    print("\nGrid will run for 30 seconds...")
                    await asyncio.sleep(30)
                    
                    # Stop the grid
                    print("\nStopping grid...")
                    async with session.post(f'http://localhost:3002/grid/{strategy_id}/stop', 
                                          json={'version': 'v2'}) as stop_resp:
                        if stop_resp.status == 200:
                            stop_data = await stop_resp.json()
                            if stop_data['success']:
                                print(f" Grid stopped successfully")
                                print(f"Cancelled orders: {stop_data['cancelled_orders']}")
                else:
                    print(f" Failed to create grid: {data.get('error', 'Unknown error')}")
            else:
                error_text = await resp.text()
                print(f" Error creating grid: {resp.status} - {error_text}")

if __name__ == "__main__":
    asyncio.run(test_create_grid())