#!/usr/bin/env python3
"""
Test script to demonstrate the grid order placement issue
When current price is 198 with range 195-205 and 20 levels,
sell orders between 198-200 are missing.
"""

def calculate_grid_levels(lower_price, upper_price, grid_levels):
    """Calculate grid levels and show which orders would be placed"""
    
    # Calculate price interval (same as in grid_trading_manager_v2.py line 82)
    price_interval = (upper_price - lower_price) / (grid_levels - 1)
    
    # Create grid levels (same as lines 118-121)
    levels = []
    for i in range(grid_levels):
        price_level = lower_price + (i * price_interval)
        levels.append(price_level)
    
    return levels, price_interval

def find_closest_level(levels, current_price):
    """Find the level closest to current price (same as lines 183-191)"""
    closest_idx = None
    min_diff = float('inf')
    
    for idx, level_price in enumerate(levels):
        diff = abs(level_price - current_price)
        if diff < min_diff:
            min_diff = diff
            closest_idx = idx
    
    return closest_idx

def simulate_order_placement(lower_price, upper_price, grid_levels, current_price):
    """Simulate the grid order placement logic"""
    
    print(f"\nGrid Configuration:")
    print(f"  Range: ${lower_price} - ${upper_price}")
    print(f"  Grid Levels: {grid_levels}")
    print(f"  Current Price: ${current_price}")
    
    # Calculate grid levels
    levels, price_interval = calculate_grid_levels(lower_price, upper_price, grid_levels)
    print(f"  Price Interval: ${price_interval:.3f}")
    
    # Find closest level to current price
    closest_idx = find_closest_level(levels, current_price)
    closest_level = levels[closest_idx]
    
    print(f"\n  Closest level to current price: Level {closest_idx} at ${closest_level:.3f}")
    print(f"  Distance from current price: ${abs(closest_level - current_price):.3f}")
    
    # Show all grid levels and which orders would be placed
    print(f"\nGrid Levels and Orders:")
    print(f"{'Level':>5} | {'Price':>10} | {'Side':>6} | {'Status':>15}")
    print("-" * 50)
    
    buy_orders = []
    sell_orders = []
    
    for idx, level_price in enumerate(levels):
        # Skip the level closest to current price (lines 199-202)
        if idx == closest_idx:
            status = "SKIPPED"
            side = "---"
        else:
            # Determine order side (lines 205-208)
            if level_price < current_price:
                side = "BUY"
                status = "WILL PLACE"
                buy_orders.append(level_price)
            else:
                side = "SELL"
                status = "WILL PLACE"
                sell_orders.append(level_price)
        
        print(f"{idx:5d} | ${level_price:9.3f} | {side:6s} | {status:15s}")
    
    # Analysis
    print(f"\nOrder Placement Summary:")
    print(f"  Total grid levels: {grid_levels}")
    print(f"  Orders to place: {grid_levels - 1} (one level skipped)")
    print(f"  Buy orders: {len(buy_orders)}")
    print(f"  Sell orders: {len(sell_orders)}")
    
    # Find the gap issue
    if sell_orders:
        first_sell = min(sell_orders)
        gap = first_sell - current_price
        print(f"\n  ISSUE IDENTIFIED:")
        print(f"  Current price: ${current_price}")
        print(f"  First sell order: ${first_sell:.3f}")
        print(f"  Gap without sell orders: ${gap:.3f}")
        
        # Show what sell orders are in the 198-200 range
        sells_in_range = [p for p in sell_orders if 198 <= p <= 200]
        print(f"\n  Sell orders between $198-$200: {len(sells_in_range)}")
        if sells_in_range:
            for price in sells_in_range:
                print(f"    - ${price:.3f}")
        else:
            print("    - NONE! This is the problem.")

# Test Case 1: Original reported issue
print("="*60)
print("TEST CASE 1: User's Reported Configuration")
print("="*60)
simulate_order_placement(195, 205, 20, 198)

# Test Case 2: Show how the interval affects placement
print("\n" + "="*60)
print("TEST CASE 2: Same Range with More Grid Levels")
print("="*60)
simulate_order_placement(195, 205, 40, 198)

# Test Case 3: Different current price
print("\n" + "="*60)
print("TEST CASE 3: Current Price at 199")
print("="*60)
simulate_order_placement(195, 205, 20, 199)