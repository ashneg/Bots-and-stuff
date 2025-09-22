"""
Grid Trading Manager with Trade Monitoring

This module handles grid trading with automatic order placement
when trades are executed. It monitors trades via WebSocket and
maintains the grid by placing new orders.
"""

import json
import asyncio
import logging
from typing import Dict, List, Optional, Tuple, Any
from datetime import datetime
from decimal import Decimal
import websockets

from src.client import LighterClientManager
from src.orders import OrderManager
from src.logger import LighterLogger


class GridTradingManager:
    """Manages grid trading with trade monitoring and automatic order placement"""
    
    def __init__(self, client_manager: LighterClientManager, order_manager: OrderManager, ws_manager=None):
        self.client_manager = client_manager
        self.order_manager = order_manager
        self.ws_manager = ws_manager
        logger_manager = LighterLogger(service_name='grid_trading_manager')
        self.logger = logger_manager.get_logger()
        
        # Grid configurations by strategy
        self.grid_configs: Dict[str, Dict] = {}
        
        # Active grid orders by strategy
        self.grid_orders: Dict[str, List[Dict]] = {}
        
        # WebSocket connection
        self.ws_connection = None
        self.ws_task = None
        
        # Trade monitoring
        self.monitored_markets: Dict[int, str] = {}  # market_id -> strategy_id
        
    async def create_grid(self, strategy_id: str, symbol: str, lower_price: float, 
                         upper_price: float, grid_levels: int, total_liquidity: float) -> Dict:
        """
        Create a grid trading setup with trade monitoring
        
        Args:
            strategy_id: Unique strategy identifier
            symbol: Trading symbol (e.g., 'BTC-PERP')
            lower_price: Lower bound of the grid
            upper_price: Upper bound of the grid
            grid_levels: Number of grid levels
            total_liquidity: Total liquidity to distribute
            
        Returns:
            Grid creation result with order details
        """
        try:
            self.logger.info(f" Creating grid for {strategy_id}: {symbol} "
                           f"[{lower_price} - {upper_price}] with {grid_levels} levels")
            
            # Get market info
            market_info = await self._get_market_info(symbol)
            if not market_info:
                raise ValueError(f"Market {symbol} not found")
            
            market_id = market_info['market_id']
            tick_size = market_info.get('tick_size', 0.01)
            
            # Store grid configuration
            self.grid_configs[strategy_id] = {
                'symbol': symbol,
                'market_id': market_id,
                'lower_price': lower_price,
                'upper_price': upper_price,
                'grid_levels': grid_levels,
                'total_liquidity': total_liquidity,
                'tick_size': tick_size,
                'created_at': datetime.utcnow().isoformat()
            }
            
            # Get current market price first
            current_price = await self._get_current_price(symbol)
            if current_price is None:
                self.logger.warning(f" Could not fetch current price for {symbol}, using mid-point")
                current_price = (lower_price + upper_price) / 2
            else:
                self.logger.info(f" Current market price for {symbol}: ${current_price}")
            
            # Calculate grid levels
            price_step = (upper_price - lower_price) / (grid_levels - 1)
            order_size = total_liquidity / grid_levels / ((lower_price + upper_price) / 2)
            
            # Create initial grid orders
            placed_orders = []
            failed_orders = []
            
            # Count buy/sell orders for logging
            buy_count = 0
            sell_count = 0
            
            # CRITICAL: Grid Bot Logic
            # 1. Place buy orders BELOW current price
            # 2. Place sell orders ABOVE current price
            # 3. When order executes, immediately place opposite order at same price
            # 4. Maintain exactly grid_levels orders at all times
            
            self.logger.info(f" Current market price: ${current_price}")
            self.logger.info(f" Grid range: ${lower_price} - ${upper_price} with {grid_levels} levels")
            
            # Place orders at ALL grid levels
            for i in range(grid_levels):
                price = lower_price + (i * price_step)
                # Round to tick size
                price = round(price / tick_size) * tick_size
                
                # Skip the exact current price to avoid immediate fills
                if abs(price - current_price) < tick_size:
                    self.logger.info(f" Skipping order at current price: ${price}")
                    continue
                
                # Standard grid bot logic: buy below, sell above
                if price < current_price:
                    side = 'buy'
                    buy_count += 1
                else:
                    side = 'sell'
                    sell_count += 1
                
                # Create order
                client_order_id = f"{strategy_id}_grid_{i}_{side}"
                
                try:
                    success, result = await self.order_manager.create_limit_order(
                        symbol=symbol,
                        size=order_size,
                        side=side,
                        price=price,
                        client_order_id=client_order_id
                    )
                    
                    if success:
                        order_data = result['order']
                        order_data['grid_level'] = i
                        order_data['strategy_id'] = strategy_id
                        placed_orders.append(order_data)
                        self.logger.info(f" Placed grid {side} order at {price}: {order_data['orderId']}")
                    else:
                        failed_orders.append({
                            'level': i,
                            'side': side,
                            'price': price,
                            'error': result.get('error')
                        })
                        
                except Exception as e:
                    self.logger.error(f" Failed to place grid order at level {i}: {e}")
                    failed_orders.append({
                        'level': i,
                        'side': side,
                        'price': price,
                        'error': str(e)
                    })
            
            # Store grid orders with enhanced tracking
            self.grid_orders[strategy_id] = placed_orders
            
            # Create order lookup table for faster matching
            self.order_lookup = getattr(self, 'order_lookup', {})
            self.order_lookup[strategy_id] = {
                'by_price_side': {},  # Key: f"{price}_{side}", Value: order
                'by_order_id': {},    # Key: orderId, Value: order
            }
            
            for order in placed_orders:
                price_key = f"{order['price']}_{order['side']}"
                self.order_lookup[strategy_id]['by_price_side'][price_key] = order
                self.order_lookup[strategy_id]['by_order_id'][order['orderId']] = order
            
            # Log order distribution
            self.logger.info(f" Grid created: {buy_count} buy orders, {sell_count} sell orders (current price: ${current_price})")
            
            # Start monitoring trades for this market
            self.monitored_markets[market_id] = strategy_id
            
            # Start WebSocket monitoring if not already running
            if not self.ws_task or self.ws_task.done():
                self.ws_task = asyncio.create_task(self._run_websocket_monitor())
            
            # Start periodic grid maintenance
            asyncio.create_task(self._periodic_grid_maintenance(strategy_id))
            
            return {
                'success': True,
                'strategy_id': strategy_id,
                'symbol': symbol,
                'market_id': market_id,
                'grid_config': self.grid_configs[strategy_id],
                'placed_orders': len(placed_orders),
                'failed_orders': len(failed_orders),
                'orders': placed_orders[:5],  # First 5 orders as sample
                'errors': failed_orders
            }
            
        except Exception as e:
            self.logger.error(f" Failed to create grid: {e}")
            return {
                'success': False,
                'error': str(e)
            }
    
    async def _run_websocket_monitor(self):
        """Run WebSocket connection to monitor trades"""
        try:
            # Get WebSocket URL from configuration
            host = self.client_manager.config.base_url.replace("https://", "").replace("/api/v1", "")
            ws_url = f"wss://{host}/stream"
            
            self.logger.info(f" Connecting to WebSocket: {ws_url}")
            
            # Configure WebSocket with ping/pong handling
            async with websockets.connect(
                ws_url,
                ping_interval=20,  # Send ping every 20 seconds
                ping_timeout=10,   # Wait 10 seconds for pong
                close_timeout=10
            ) as websocket:
                self.ws_connection = websocket
                
                # Wait for connection
                connected_msg = await websocket.recv()
                self.logger.info(f" WebSocket connected: {connected_msg}")
                
                # Subscribe to trade channels for monitored markets
                for market_id in self.monitored_markets.keys():
                    subscribe_msg = {
                        "type": "subscribe",
                        "channel": f"trade/{market_id}"
                    }
                    await websocket.send(json.dumps(subscribe_msg))
                    self.logger.info(f" Subscribed to trades for market {market_id}")
                
                # Create ping task
                async def send_ping():
                    while not websocket.closed:
                        try:
                            ping_msg = {"type": "ping"}
                            await websocket.send(json.dumps(ping_msg))
                            self.logger.debug(" Sent ping to WebSocket")
                            await asyncio.sleep(30)  # Send ping every 30 seconds
                        except Exception as e:
                            self.logger.error(f" Error sending ping: {e}")
                            break
                
                # Start ping task
                ping_task = asyncio.create_task(send_ping())
                
                try:
                    # Listen for messages
                    async for message in websocket:
                        await self._handle_websocket_message(json.loads(message))
                finally:
                    ping_task.cancel()
                    
        except Exception as e:
            self.logger.error(f" WebSocket error: {e}")
            # Reconnect after a delay
            await asyncio.sleep(5)
            if self.monitored_markets:  # Only reconnect if we have markets to monitor
                self.ws_task = asyncio.create_task(self._run_websocket_monitor())
    
    async def _handle_websocket_message(self, message: Dict):
        """Handle incoming WebSocket messages"""
        try:
            msg_type = message.get('type')
            
            # Log all messages for debugging
            if msg_type != 'pong':  # Don't log pong messages to reduce noise
                self.logger.info(f" WebSocket message: {message}")
            
            if msg_type == 'subscribed':
                self.logger.info(f" Subscribed to channel: {message.get('channel')}")
                
            elif msg_type == 'update/trade':  # Changed from 'trade' to 'update/trade'
                # Handle trade execution
                self.logger.info(f" Trade message received: {message}")
                
                # Extract trades array from message
                trades = message.get('trades', [])
                if not trades:
                    self.logger.warning(f" No trades in message: {message}")
                    return
                
                # Extract market_id from channel (format: "trade:2")
                channel = message.get('channel', '')
                if channel.startswith('trade:'):
                    market_id = int(channel.split(':')[1])
                    
                    # Process each trade in the trades array
                    for trade in trades:
                        # Skip liquidation trades
                        if trade.get('type') == 'liquidation':
                            continue
                        await self._handle_trade_execution(market_id, trade)
                else:
                    self.logger.warning(f" Could not extract market_id from channel: {channel}")
                    
            elif msg_type == 'error':
                self.logger.error(f" WebSocket error: {message}")
                
            elif msg_type == 'pong':
                self.logger.debug(" Received pong from WebSocket")
                
        except Exception as e:
            self.logger.error(f" Error handling WebSocket message: {e}")
    
    async def _handle_trade_execution(self, market_id: int, trade: Dict):
        """Handle trade execution and place new grid orders"""
        try:
            strategy_id = self.monitored_markets.get(market_id)
            if not strategy_id:
                return
            
            # Get grid configuration and orders
            grid_config = self.grid_configs.get(strategy_id)
            if not grid_config:
                return
                
            grid_orders = self.grid_orders.get(strategy_id, [])
            if not grid_orders:
                return
            
            # Extract trade details
            executed_price = float(trade.get('price', 0))
            executed_size = float(trade.get('size', 0))
            
            # Extract order IDs from trade - WebSocket uses ask_id/bid_id
            ask_id = trade.get('ask_id')
            bid_id = trade.get('bid_id')
            ask_account_id = trade.get('ask_account_id')
            bid_account_id = trade.get('bid_account_id')
            is_maker_ask = trade.get('is_maker_ask', False)
            
            # Our account ID from config
            our_account_id = self.client_manager.config.account_index
            
            # Check if we're involved in this trade
            if ask_account_id != our_account_id and bid_account_id != our_account_id:
                # Not our trade
                return
            
            # Determine which side we executed
            if ask_account_id == our_account_id:
                executed_side = 'sell'
                executed_order_id = ask_id
            else:
                executed_side = 'buy'
                executed_order_id = bid_id
                
            self.logger.info(f" Our account ({our_account_id}) executed {executed_side} at ${executed_price}, size: {executed_size}")
            
            # Track if this is one of our grid orders
            our_order_executed = False
            executed_order = None
            
            # Find matching grid order by price, side, and status
            for i, grid_order in enumerate(grid_orders):
                # Check if order matches by price and side
                # Use a small tolerance for price comparison due to floating point
                price_matches = abs(float(grid_order['price']) - executed_price) < 0.01
                side_matches = grid_order['side'] == executed_side
                is_active = grid_order.get('status') in ['pending', 'open', None]  # None for backwards compatibility
                
                if price_matches and side_matches and is_active:
                    our_order_executed = True
                    executed_order = grid_order
                    # Update order status
                    grid_orders[i]['status'] = 'filled'
                    self.logger.info(f" Our grid order executed! {grid_order.get('client_order_id', grid_order['orderId'])} at ${executed_price}")
                    break
            
            if not our_order_executed:
                # This could be one of our orders that we don't have tracked properly
                # Still place a replacement if it's at a grid level price
                price_step = (grid_config['upper_price'] - grid_config['lower_price']) / (grid_config['grid_levels'] - 1)
                
                # Check if price is near a grid level
                for i in range(grid_config['grid_levels']):
                    grid_price = grid_config['lower_price'] + (i * price_step)
                    grid_price = round(grid_price / grid_config['tick_size']) * grid_config['tick_size']
                    
                    if abs(grid_price - executed_price) < grid_config['tick_size']:
                        self.logger.info(f" Trade at grid level detected at ${executed_price}, placing replacement")
                        our_order_executed = True
                        break
                
                if not our_order_executed:
                    self.logger.info(f" Trade not from our grid, ignoring")
                    return
            
            self.logger.info(f" Grid order {executed_side} executed at ${executed_price}, size: {executed_size}")
            
            # Calculate order size
            order_size = grid_config['total_liquidity'] / grid_config['grid_levels'] / ((grid_config['lower_price'] + grid_config['upper_price']) / 2)
            tick_size = grid_config['tick_size']
            
            # PROPER GRID BOT LOGIC:
            # When buy fills  place sell at next HIGHER grid level
            # When sell fills  place buy at next LOWER grid level
            
            price_step = (grid_config['upper_price'] - grid_config['lower_price']) / (grid_config['grid_levels'] - 1)
            
            if executed_side == 'buy':
                # Buy was executed, place sell at next higher grid level
                opposite_side = 'sell'
                
                # Get all active order prices to avoid duplicates
                active_prices = await self._get_active_order_prices(strategy_id, 'sell')
                
                # Find next available sell level
                replacement_price = executed_price + price_step
                replacement_price = round(replacement_price / tick_size) * tick_size
                
                # Keep looking for an unoccupied level
                attempts = 0
                while round(replacement_price, 3) in active_prices and attempts < 10:
                    self.logger.info(f" Price level ${replacement_price} already has an order, checking next level")
                    replacement_price += price_step
                    replacement_price = round(replacement_price / tick_size) * tick_size
                    attempts += 1
                
                # Don't place order above upper bound
                if replacement_price > grid_config['upper_price']:
                    self.logger.warning(f" Next grid level ${replacement_price} exceeds upper bound ${grid_config['upper_price']}, skipping")
                    return
                    
                self.logger.info(f" Buy executed at ${executed_price}, placing sell at next available level ${replacement_price}")
            else:  # executed_side == 'sell'
                # Sell was executed, place buy at next lower grid level
                opposite_side = 'buy'
                
                # Get all active order prices to avoid duplicates
                active_prices = await self._get_active_order_prices(strategy_id, 'buy')
                
                # Find next available buy level
                replacement_price = executed_price - price_step
                replacement_price = round(replacement_price / tick_size) * tick_size
                
                # Keep looking for an unoccupied level
                attempts = 0
                while round(replacement_price, 3) in active_prices and attempts < 10:
                    self.logger.info(f" Price level ${replacement_price} already has an order, checking next level")
                    replacement_price -= price_step
                    replacement_price = round(replacement_price / tick_size) * tick_size
                    attempts += 1
                
                # Don't place order below lower bound
                if replacement_price < grid_config['lower_price']:
                    self.logger.warning(f" Next grid level ${replacement_price} below lower bound ${grid_config['lower_price']}, skipping")
                    return
                    
                self.logger.info(f" Sell executed at ${executed_price}, placing buy at next available level ${replacement_price}")
            
            # Place the opposite order at the calculated replacement price
            client_order_id = f"{strategy_id}_grid_replace_{int(datetime.utcnow().timestamp())}_{opposite_side}"
            
            # Place the replacement order
            success, result = await self.order_manager.create_limit_order(
                symbol=grid_config['symbol'],
                size=order_size,
                side=opposite_side,
                price=replacement_price,
                client_order_id=client_order_id
            )
            
            if success:
                self.logger.info(f" Placed replacement {opposite_side} order at ${replacement_price} after {executed_side} execution at ${executed_price}")
                # Add to tracked orders
                if strategy_id in self.grid_orders:
                    order_data = result['order']
                    order_data['strategy_id'] = strategy_id
                    order_data['grid_level'] = f"replacement"
                    order_data['client_order_id'] = client_order_id
                    self.grid_orders[strategy_id].append(order_data)
                    
                    # Check active order count from API
                    active_count = await self._count_active_orders(strategy_id)
                    target_count = grid_config['grid_levels']
                    
                    self.logger.info(f" Grid status: {active_count}/{target_count} active orders")
                    
                    # If we have fewer orders than target, restore missing ones
                    if active_count < target_count:
                        self.logger.warning(f" Grid has {active_count} orders but needs {target_count}, restoring missing orders...")
                        await self._restore_missing_orders(strategy_id)
            else:
                self.logger.error(f" Failed to place replacement order: {result.get('error')}")
                
        except Exception as e:
            self.logger.error(f" Error handling trade execution: {e}")
    
    async def stop_grid(self, strategy_id: str) -> Dict:
        """Stop grid trading and cancel all orders"""
        try:
            self.logger.info(f" Stopping grid for strategy {strategy_id}")
            
            # Remove from monitored markets
            grid_config = self.grid_configs.get(strategy_id)
            if grid_config:
                market_id = grid_config.get('market_id')
                if market_id in self.monitored_markets:
                    del self.monitored_markets[market_id]
            
            # Cancel all grid orders
            cancelled = []
            failed = []
            
            orders = self.grid_orders.get(strategy_id, [])
            for order in orders:
                try:
                    success, result = await self.order_manager.cancel_order(
                        order_id=order['orderId'],
                        symbol=grid_config['symbol']
                    )
                    if success:
                        cancelled.append(order['orderId'])
                    else:
                        failed.append({
                            'order_id': order['orderId'],
                            'error': result.get('error')
                        })
                except Exception as e:
                    failed.append({
                        'order_id': order['orderId'],
                        'error': str(e)
                    })
            
            # Clean up stored data
            if strategy_id in self.grid_configs:
                del self.grid_configs[strategy_id]
            if strategy_id in self.grid_orders:
                del self.grid_orders[strategy_id]
            
            # Close WebSocket if no more markets to monitor
            if not self.monitored_markets and self.ws_connection:
                await self.ws_connection.close()
                self.ws_connection = None
            
            return {
                'success': True,
                'strategy_id': strategy_id,
                'cancelled_orders': len(cancelled),
                'failed_cancellations': len(failed),
                'details': {
                    'cancelled': cancelled[:10],  # First 10
                    'failed': failed
                }
            }
            
        except Exception as e:
            self.logger.error(f" Failed to stop grid: {e}")
            return {
                'success': False,
                'error': str(e)
            }
    
    async def _get_market_info(self, symbol: str) -> Optional[Dict]:
        """Get market information for a symbol"""
        try:
            # Get market info from Lighter API
            if not self.client_manager.is_api_available():
                self.logger.error("API client not available")
                return None
            
            order_api = self.client_manager.get_order_api()
            order_books = await order_api.order_books()
            
            # Find the market for this symbol
            for book in order_books.order_books:
                if book.symbol.upper() == symbol.upper():
                    # Calculate tick size from supported price decimals
                    tick_size = 1 / (10 ** book.supported_price_decimals)
                    
                    return {
                        'market_id': book.market_id,
                        'symbol': book.symbol,
                        'tick_size': tick_size,
                        'min_size': float(book.min_base_amount),
                        'max_leverage': 10  # Default, could be fetched from market info
                    }
            
            self.logger.error(f"Market {symbol} not found")
            return None
            
        except Exception as e:
            self.logger.error(f" Failed to get market info: {e}")
            return None
    
    async def _get_current_price(self, symbol: str) -> Optional[float]:
        """Get current market price for a symbol"""
        try:
            # First try WebSocket manager if available
            if self.ws_manager:
                mid_price = self.ws_manager.get_mid_price(symbol)
                if mid_price is not None:
                    self.logger.info(f"Current mid price for {symbol} from WebSocket: {mid_price}")
                    return mid_price
                else:
                    self.logger.warning(f"No WebSocket price available for {symbol}")
            
            # Fallback: Since REST API doesn't provide order book depth,
            # we can't get current price without WebSocket
            self.logger.error(f"Cannot get current price for {symbol} - WebSocket required")
            return None
            
        except Exception as e:
            self.logger.error(f" Failed to get current price: {e}")
            return None
    
    async def _count_active_orders(self, strategy_id: str) -> int:
        """Count active orders for a strategy by checking order status"""
        try:
            if not self.client_manager.is_authenticated():
                return 0
                
            # Get account orders from API
            account_api = self.client_manager.get_account_api()
            account_index = self.client_manager.config.account_index
            
            # Get account details which includes open order count
            account_details = await account_api.account("index", str(account_index))
            
            if account_details and hasattr(account_details, 'account'):
                account = account_details.account
                if hasattr(account, 'positions') and account.positions:
                    # Count open orders for our market
                    grid_config = self.grid_configs.get(strategy_id)
                    if grid_config:
                        market_id = grid_config['market_id']
                        for pos in account.positions:
                            if hasattr(pos, 'market_id') and pos.market_id == market_id:
                                open_order_count = getattr(pos, 'open_order_count', 0)
                                self.logger.info(f" Market {market_id} has {open_order_count} open orders")
                                return open_order_count
            
            # Fallback to local tracking
            grid_orders = self.grid_orders.get(strategy_id, [])
            active_count = sum(1 for order in grid_orders if order.get('status') in ['pending', 'open', None])
            return active_count
            
        except Exception as e:
            self.logger.error(f" Error counting active orders: {e}")
            return 0
    
    async def _restore_missing_orders(self, strategy_id: str):
        """Restore missing grid orders to maintain target count"""
        try:
            grid_config = self.grid_configs.get(strategy_id)
            if not grid_config:
                return
                
            # Get current price
            current_price = await self._get_current_price(grid_config['symbol'])
            if current_price is None:
                self.logger.error(" Cannot restore orders without current price")
                return
                
            # Calculate grid levels
            price_step = (grid_config['upper_price'] - grid_config['lower_price']) / (grid_config['grid_levels'] - 1)
            order_size = grid_config['total_liquidity'] / grid_config['grid_levels'] / ((grid_config['lower_price'] + grid_config['upper_price']) / 2)
            
            # Check which levels need orders
            existing_orders = self.grid_orders.get(strategy_id, [])
            active_prices = set()
            
            for order in existing_orders:
                if order.get('status') in ['pending', 'open', None]:
                    active_prices.add(round(float(order['price']), 2))
            
            orders_placed = 0
            
            # Place orders at missing grid levels
            for i in range(grid_config['grid_levels']):
                price = grid_config['lower_price'] + (i * price_step)
                price = round(price / grid_config['tick_size']) * grid_config['tick_size']
                
                # Skip if we already have an order at this price
                if round(price, 2) in active_prices:
                    continue
                    
                # Skip the exact current price
                if abs(price - current_price) < grid_config['tick_size']:
                    continue
                
                # Determine side based on current price
                # Buy orders below current price, sell orders above
                if price < current_price - tick_size:
                    side = 'buy'
                elif price > current_price + tick_size:
                    side = 'sell'
                else:
                    # Skip orders too close to current price
                    continue
                
                # Place order
                client_order_id = f"{strategy_id}_grid_restore_{int(datetime.utcnow().timestamp())}_{side}_{i}"
                
                try:
                    success, result = await self.order_manager.create_limit_order(
                        symbol=grid_config['symbol'],
                        size=order_size,
                        side=side,
                        price=price,
                        client_order_id=client_order_id
                    )
                    
                    if success:
                        order_data = result['order']
                        order_data['grid_level'] = i
                        order_data['strategy_id'] = strategy_id
                        existing_orders.append(order_data)
                        orders_placed += 1
                        self.logger.info(f" Restored grid {side} order at ${price}")
                except Exception as e:
                    self.logger.error(f" Failed to restore order at ${price}: {e}")
            
            if orders_placed > 0:
                self.logger.info(f" Restored {orders_placed} missing grid orders")
                self.grid_orders[strategy_id] = existing_orders
                
        except Exception as e:
            self.logger.error(f" Error restoring missing orders: {e}")
    
    async def _get_active_order_prices(self, strategy_id: str, side: str) -> set:
        """Get all active order prices for a specific side to avoid duplicates"""
        try:
            active_prices = set()
            
            # First check local tracking
            for order in self.grid_orders.get(strategy_id, []):
                if order.get('status') in ['pending', 'open', None] and order.get('side') == side:
                    active_prices.add(round(float(order['price']), 3))
            
            # TODO: Also check actual open orders from API for more accuracy
            # This would require fetching open orders from the exchange
            
            self.logger.info(f" Found {len(active_prices)} active {side} orders at prices: {sorted(active_prices)}")
            return active_prices
            
        except Exception as e:
            self.logger.error(f" Error getting active order prices: {e}")
            return set()
    
    async def _periodic_grid_maintenance(self, strategy_id: str):
        """Periodically check and maintain grid orders at target count"""
        try:
            while strategy_id in self.grid_configs:
                await asyncio.sleep(30)  # Check every 30 seconds
                
                if strategy_id not in self.monitored_markets.values():
                    # Grid stopped
                    break
                    
                grid_config = self.grid_configs.get(strategy_id)
                if not grid_config:
                    break
                    
                # Count active orders
                active_count = await self._count_active_orders(strategy_id)
                target_count = grid_config['grid_levels']
                
                if active_count < target_count:
                    self.logger.warning(f" Periodic check: Grid has {active_count}/{target_count} orders, restoring...")
                    await self._restore_missing_orders(strategy_id)
                elif active_count > target_count:
                    self.logger.warning(f" Grid has too many orders: {active_count}/{target_count}")
                else:
                    self.logger.debug(f" Grid maintaining {active_count}/{target_count} orders correctly")
                    
        except Exception as e:
            self.logger.error(f" Error in periodic grid maintenance: {e}")
    
    def get_grid_status(self, strategy_id: str) -> Dict:
        """Get current status of a grid trading strategy"""
        try:
            config = self.grid_configs.get(strategy_id)
            if not config:
                return {
                    'success': False,
                    'error': 'Strategy not found'
                }
            
            orders = self.grid_orders.get(strategy_id, [])
            active_orders = [o for o in orders if o.get('status') not in ['filled', 'cancelled']]
            
            return {
                'success': True,
                'strategy_id': strategy_id,
                'config': config,
                'total_orders': len(orders),
                'active_orders': len(active_orders),
                'monitoring': config['market_id'] in self.monitored_markets,
                'websocket_connected': self.ws_connection is not None and not self.ws_connection.closed
            }
            
        except Exception as e:
            self.logger.error(f" Failed to get grid status: {e}")
            return {
                'success': False,
                'error': str(e)
            }