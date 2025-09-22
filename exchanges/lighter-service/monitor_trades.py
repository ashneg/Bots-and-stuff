#!/usr/bin/env python3
"""
Monitor trades for debugging grid bot order tracking
"""

import asyncio
import logging
import json
import websockets
from datetime import datetime

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(levelname)s - %(message)s'
)

# Your account ID - update this based on your config
YOUR_ACCOUNT_ID = 281474976710654  # Update this!

async def monitor_trades():
    """Monitor WebSocket trades to debug order tracking"""
    
    # WebSocket URL - update host as needed
    ws_url = "wss://testnet.lighter.xyz/stream"
    
    print(f"\n{'='*60}")
    print(f"Trade Monitor - Debugging Grid Bot")
    print(f"{'='*60}")
    print(f"WebSocket URL: {ws_url}")
    print(f"Your Account ID: {YOUR_ACCOUNT_ID}")
    print(f"{'='*60}\n")
    
    try:
        async with websockets.connect(
            ws_url,
            ping_interval=20,
            ping_timeout=10,
            close_timeout=10
        ) as websocket:
            
            # Wait for connection
            connected_msg = await websocket.recv()
            print(f" Connected: {connected_msg}\n")
            
            # Subscribe to BTC-PERP trades (market_id = 2)
            subscribe_msg = {
                "type": "subscribe",
                "channel": "trade:2"  # BTC-PERP
            }
            await websocket.send(json.dumps(subscribe_msg))
            print(f" Subscribed to trade:2 (BTC-PERP)\n")
            
            # Monitor messages
            print("Monitoring trades... (Press Ctrl+C to stop)\n")
            print("-" * 80)
            
            async for message in websocket:
                msg = json.loads(message)
                
                # Skip pings/pongs
                if msg.get('type') in ['ping', 'pong']:
                    continue
                
                # Handle trade messages
                if msg.get('type') == 'update/trade':
                    trades = msg.get('trades', [])
                    
                    for trade in trades:
                        # Skip liquidations
                        if trade.get('type') == 'liquidation':
                            continue
                        
                        # Check if we're involved
                        ask_account_id = trade.get('ask_account_id')
                        bid_account_id = trade.get('bid_account_id')
                        
                        if ask_account_id == YOUR_ACCOUNT_ID or bid_account_id == YOUR_ACCOUNT_ID:
                            # Our trade!
                            print(f"\n YOUR TRADE DETECTED at {datetime.now().strftime('%H:%M:%S')}:")
                            
                            if ask_account_id == YOUR_ACCOUNT_ID:
                                print(f"   - Side: SELL (you were the ask)")
                                print(f"   - Order ID: {trade.get('ask_id')}")
                            else:
                                print(f"   - Side: BUY (you were the bid)")
                                print(f"   - Order ID: {trade.get('bid_id')}")
                            
                            print(f"   - Price: ${trade.get('price')}")
                            print(f"   - Size: {trade.get('size')}")
                            print(f"   - USD Amount: ${trade.get('usd_amount')}")
                            print(f"   - Trade ID: {trade.get('trade_id')}")
                            print(f"   - Is Maker Ask: {trade.get('is_maker_ask')}")
                            print(f"   - Counterparty: {bid_account_id if ask_account_id == YOUR_ACCOUNT_ID else ask_account_id}")
                            print("-" * 80)
                        else:
                            # Other trades - show summary
                            price = trade.get('price')
                            size = trade.get('size')
                            print(f"[{datetime.now().strftime('%H:%M:%S')}] Trade: {size} @ ${price} (accounts: {ask_account_id} <-> {bid_account_id})")
                
                elif msg.get('type') == 'subscribed':
                    print(f" Subscription confirmed: {msg.get('channel')}\n")
                
    except KeyboardInterrupt:
        print("\n\n Monitoring stopped by user")
    except Exception as e:
        print(f"\n Error: {e}")

if __name__ == "__main__":
    # Run the monitor
    asyncio.run(monitor_trades())