"""
Grid Trading Manager V2 - Proper Grid Bot Implementation

This module implements a proper grid trading bot that:
1. Creates a hashmap of all grid levels
2. Takes an initial position based on current price vs midpoint
3. Places orders at grid levels (not intervals)
4. Maintains N-1 open orders for N grid levels
5. Replaces orders as they fill
"""

import json
import asyncio
import logging
from typing import Dict, List, Optional, Tuple, Any, Set
from datetime import datetime
from decimal import Decimal
import websockets
from collections import OrderedDict

from src.client import LighterClientManager
from src.orders import OrderManager
from src.logger import LighterLogger


class GridTradingManagerV2:
    """Grid trading manager with proper grid bot logic"""
    
    def __init__(self, client_manager: LighterClientManager, order_manager: OrderManager, ws_manager=None):
        self.client_manager = client_manager
        self.order_manager = order_manager
        self.ws_manager = ws_manager
        logger_manager = LighterLogger(service_name='grid_trading_v2')
        self.logger = logger_manager.get_logger()
        
        # Grid configurations by strategy
        self.grid_configs: Dict[str, Dict] = {}
        
        # Grid levels hashmap: strategy_id -> {price_level: order_info}
        self.grid_levels: Dict[str, OrderedDict] = {}
        
        # Active orders: strategy_id -> {order_id: order_data}
        self.active_orders: Dict[str, Dict] = {}
        
        # WebSocket connection
        self.ws_connection = None
        self.ws_task = None
        
        # Monitored markets
        self.monitored_markets: Dict[int, str] = {}  # market_id -> strategy_id
        
    async def create_grid(self, strategy_id: str, symbol: str, lower_price: float, 
                         upper_price: float, grid_levels: int, total_liquidity: float,
                         current_price: Optional[float] = None) -> Dict:
        """
        Create a grid trading setup following proper grid bot logic
        
        Args:
            strategy_id: Unique strategy identifier
            symbol: Trading symbol (e.g., 'BTC-PERP')
            lower_price: Lower bound of the grid
            upper_price: Upper bound of the grid
            grid_levels: Number of grid levels (N)
            total_liquidity: Total liquidity to distribute
            
        Returns:
            Grid creation result with order details
        """
        try:
            self.logger.info(f" Creating grid V2 for {strategy_id}: {symbol} "
                           f"[{lower_price} - {upper_price}] with {grid_levels} levels")
            
            # Get market info
            market_info = await self._get_market_info(symbol)
            if not market_info:
                raise ValueError(f"Market {symbol} not found")
            
            market_id = market_info['market_id']
            tick_size = market_info.get('tick_size', 0.01)
            
            # Calculate grid parameters
            price_interval = (upper_price - lower_price) / (grid_levels - 1)
            liquidity_per_bin = total_liquidity / (grid_levels - 1)  # N-1 intervals
            grid_midpoint = (lower_price + upper_price) / 2
            
            # Get current market price - use provided price or fetch from WebSocket
            if current_price is None:
                current_price = await self._get_current_price(symbol)
            
            # If still no price available, use grid midpoint as fallback
            if current_price is None:
                current_price = grid_midpoint
                self.logger.warning(f" Using grid midpoint ${current_price} as fallback price")
            
            self.logger.info(f" Grid parameters:")
            self.logger.info(f"   - Current price: ${current_price}")
            self.logger.info(f"   - Grid midpoint: ${grid_midpoint}")
            self.logger.info(f"   - Price interval: ${price_interval}")
            self.logger.info(f"   - Liquidity per bin: ${liquidity_per_bin}")
            
            # Store grid configuration
            self.grid_configs[strategy_id] = {
                'symbol': symbol,
                'market_id': market_id,
                'lower_price': lower_price,
                'upper_price': upper_price,
                'grid_levels': grid_levels,
                'total_liquidity': total_liquidity,
                'tick_size': tick_size,
                'price_interval': price_interval,
                'liquidity_per_bin': liquidity_per_bin,
                'grid_midpoint': grid_midpoint,
                'created_at': datetime.utcnow().isoformat()
            }
            
            # Create hashmap of all grid levels
            grid_hashmap = OrderedDict()
            for i in range(grid_levels):
                price_level = lower_price + (i * price_interval)
                price_level = round(price_level / tick_size) * tick_size
                
                grid_hashmap[price_level] = {
                    'level_index': i,
                    'price': price_level,
                    'order': None,  # Will be populated when order is placed
                    'side': None,   # Will be determined based on current price
                    'status': 'pending'
                }
            
            self.grid_levels[strategy_id] = grid_hashmap
            self.active_orders[strategy_id] = {}
            
            # Calculate initial position based on grid levels
            levels_below_current = 0
            levels_above_current = 0
            
            for price_level in grid_hashmap.keys():
                if price_level < current_price:
                    levels_below_current += 1
                elif price_level > current_price:
                    levels_above_current += 1
            
            # Calculate position size based on grid logic
            # Position = (levels below current price) * (liquidity per bin) / current price
            position_size = 0
            position_side = None
            
            if levels_below_current > 0:
                # If there are levels below current price, we need a long position
                # This represents the total value that would have been bought at lower levels
                position_size = levels_below_current * liquidity_per_bin / current_price
                position_side = 'buy'
                self.logger.info(f" {levels_below_current} grid levels below current price: Taking LONG position of {position_size} units")
            elif levels_above_current == grid_levels:
                # All levels are above current price - no initial position needed
                self.logger.info(f" All grid levels above current price: No initial position needed")
            else:
                self.logger.info(f" Current price at lowest grid level: No initial position needed")
            
            # Place initial market order if needed
            if position_size > 0 and position_side:
                self.logger.info(f" Placing initial market {position_side} order for {position_size} units")
                try:
                    success, result = await self.order_manager.create_market_order(
                        symbol=symbol,
                        size=position_size,
                        side=position_side,
                        client_order_id=f"{strategy_id}_initial_position"
                    )
                    
                    if success:
                        self.logger.info(f" Initial position created: {position_side} {position_size} @ market")
                    else:
                        self.logger.warning(f" Failed to create initial position: {result.get('error')}")
                except Exception as e:
                    self.logger.error(f" Error creating initial position: {e}")
            
            # Place grid orders at grid levels (excluding the level closest to current price)
            placed_orders = []
            failed_orders = []
            
            # Find the grid level closest to current price
            sorted_levels = sorted(grid_hashmap.keys())
            closest_level_idx = None
            min_diff = float('inf')
            
            for idx, level_price in enumerate(sorted_levels):
                diff = abs(level_price - current_price)
                if diff < min_diff:
                    min_diff = diff
                    closest_level_idx = idx
            
            self.logger.info(f" Closest grid level to current price ${current_price} is at index {closest_level_idx} "
                           f"(${sorted_levels[closest_level_idx]})")
            
            # Place orders at all grid levels with improved logic
            # Only skip levels that are extremely close to current price (within tick_size)
            for idx, grid_price in enumerate(sorted_levels):
                # Calculate the price difference
                price_diff = abs(grid_price - current_price)
                
                # Only skip if the grid level is within one tick of current price
                # This prevents gaps in order coverage
                if price_diff <= tick_size:
                    self.logger.info(f" Skipping order at grid level ${grid_price} (within tick_size of current price)")
                    grid_hashmap[grid_price]['status'] = 'skipped'
                    continue
                
                # Determine order side based on grid price vs current price
                if grid_price < current_price:
                    side = 'buy'
                else:
                    side = 'sell'
                
                # Calculate order size (in base units)
                order_size = liquidity_per_bin / grid_price
                
                # Create order
                client_order_id = f"{strategy_id}_grid_{idx}_{side}"
                
                try:
                    success, result = await self.order_manager.create_limit_order(
                        symbol=symbol,
                        size=order_size,
                        side=side,
                        price=grid_price,
                        client_order_id=client_order_id
                    )
                    
                    if success:
                        order_data = result['order']
                        order_data['grid_level_index'] = idx
                        order_data['strategy_id'] = strategy_id
                        order_data['grid_price'] = grid_price
                        
                        placed_orders.append(order_data)
                        self.active_orders[strategy_id][order_data['orderId']] = order_data
                        
                        # Update grid level tracking
                        grid_hashmap[grid_price]['order'] = order_data['orderId']
                        grid_hashmap[grid_price]['side'] = side
                        grid_hashmap[grid_price]['status'] = 'active'
                        
                        self.logger.info(f" Placed {side} order at grid level ${grid_price}")
                    else:
                        failed_orders.append({
                            'level_index': idx,
                            'side': side,
                            'price': grid_price,
                            'error': result.get('error')
                        })
                        
                except Exception as e:
                    self.logger.error(f" Failed to place order at grid level {idx}: {e}")
                    failed_orders.append({
                        'level_index': idx,
                        'side': side,
                        'price': grid_price,
                        'error': str(e)
                    })
            
            self.logger.info(f" Grid creation complete: {len(placed_orders)} orders placed, "
                           f"{len(failed_orders)} failed")
            
            # Start monitoring trades for this market
            self.monitored_markets[market_id] = strategy_id
            
            # Start WebSocket monitoring if not already running
            if not self.ws_task or self.ws_task.done():
                self.ws_task = asyncio.create_task(self._run_websocket_monitor())
            
            return {
                'success': True,
                'strategy_id': strategy_id,
                'symbol': symbol,
                'market_id': market_id,
                'grid_config': self.grid_configs[strategy_id],
                'initial_position': {
                    'side': position_side,
                    'size': position_size,
                    'levels_below': levels_below_current,
                    'levels_above': levels_above_current
                },
                'placed_orders': len(placed_orders),
                'failed_orders': len(failed_orders),
                'orders': placed_orders[:5],  # First 5 orders as sample
                'errors': failed_orders,
                'grid_levels': len(grid_hashmap),
                'max_open_orders': grid_levels - 1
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
                ping_interval=20,
                ping_timeout=10,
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
                            await asyncio.sleep(30)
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
            if self.monitored_markets:
                self.ws_task = asyncio.create_task(self._run_websocket_monitor())
    
    async def _handle_websocket_message(self, message: Dict):
        """Handle incoming WebSocket messages"""
        try:
            msg_type = message.get('type')
            
            if msg_type != 'pong':
                self.logger.debug(f" WebSocket message: {message}")
            
            if msg_type == 'subscribed':
                self.logger.info(f" Subscribed to channel: {message.get('channel')}")
                
            elif msg_type == 'update/trade':
                # Handle trade execution
                self.logger.info(f" Trade message received: {message}")
                
                # Extract trades array from message
                trades = message.get('trades', [])
                if not trades:
                    return
                
                # Extract market_id from channel
                channel = message.get('channel', '')
                if channel.startswith('trade:'):
                    market_id = int(channel.split(':')[1])
                    
                    # Process each trade
                    for trade in trades:
                        if trade.get('type') == 'liquidation':
                            continue
                        await self._handle_trade_execution(market_id, trade)
                    
        except Exception as e:
            self.logger.error(f" Error handling WebSocket message: {e}")
    
    async def _handle_trade_execution(self, market_id: int, trade: Dict):
        """Handle trade execution and place replacement orders"""
        try:
            strategy_id = self.monitored_markets.get(market_id)
            if not strategy_id:
                return
            
            # Get configurations
            grid_config = self.grid_configs.get(strategy_id)
            if not grid_config:
                return
            
            # Check if this is our trade
            our_account_id = self.client_manager.config.account_index
            ask_account_id = trade.get('ask_account_id')
            bid_account_id = trade.get('bid_account_id')
            
            self.logger.debug(f" Trade check: our_id={our_account_id}, ask_id={ask_account_id}, bid_id={bid_account_id}")
            
            if ask_account_id != our_account_id and bid_account_id != our_account_id:
                return
            
            # Determine which side we executed
            executed_price = float(trade.get('price', 0))
            executed_size = float(trade.get('size', 0))
            
            if ask_account_id == our_account_id:
                executed_side = 'sell'
            else:
                executed_side = 'buy'
            
            self.logger.info(f" Our {executed_side} order executed at ${executed_price}, size: {executed_size}")
            
            # Find which grid order was executed
            active_orders = self.active_orders.get(strategy_id, {})
            executed_order = None
            
            for order_id, order_data in active_orders.items():
                grid_price = order_data.get('grid_price', order_data.get('price'))
                if (abs(float(grid_price) - executed_price) < grid_config['tick_size'] and 
                    order_data['side'] == executed_side):
                    executed_order = order_data
                    break
            
            if not executed_order:
                self.logger.warning(f" Could not match executed trade to grid order")
                return
            
            # Remove executed order from active orders
            if executed_order['orderId'] in active_orders:
                del active_orders[executed_order['orderId']]
            
            # Get the executed grid level
            executed_grid_price = executed_order.get('grid_price')
            grid_level_index = executed_order.get('grid_level_index')
            
            # Update grid hashmap to mark this level as filled
            if strategy_id in self.grid_levels:
                if executed_grid_price in self.grid_levels[strategy_id]:
                    self.grid_levels[strategy_id][executed_grid_price]['status'] = 'filled'
                    self.grid_levels[strategy_id][executed_grid_price]['order'] = None
            
            # Get current price for determining new order placement
            current_price = await self._get_current_price(grid_config['symbol'])
            if current_price is None:
                self.logger.error(" Cannot place replacement order without current price")
                return
            
            # Determine which grid level to place the replacement order
            # If a buy was executed, place a sell at the next higher level
            # If a sell was executed, place a buy at the next lower level
            sorted_levels = sorted(self.grid_levels[strategy_id].keys())
            replacement_level_idx = None
            replacement_price = None
            
            if executed_side == 'buy':
                # Look for the next unfilled sell level above executed price
                for idx, level_price in enumerate(sorted_levels):
                    level_info = self.grid_levels[strategy_id][level_price]
                    if level_price > executed_grid_price and level_info['status'] != 'active':
                        replacement_level_idx = idx
                        replacement_price = level_price
                        new_side = 'sell'
                        break
            else:  # executed_side == 'sell'
                # Look for the next unfilled buy level below executed price
                for idx in range(len(sorted_levels) - 1, -1, -1):
                    level_price = sorted_levels[idx]
                    level_info = self.grid_levels[strategy_id][level_price]
                    if level_price < executed_grid_price and level_info['status'] != 'active':
                        replacement_level_idx = idx
                        replacement_price = level_price
                        new_side = 'buy'
                        break
            
            if replacement_price is None:
                self.logger.warning(f" No available grid level for replacement order")
                return
            
            # Calculate order size
            order_size = grid_config['liquidity_per_bin'] / replacement_price
            
            # Place replacement order
            client_order_id = f"{strategy_id}_grid_replace_{int(datetime.utcnow().timestamp())}_{new_side}"
            
            success, result = await self.order_manager.create_limit_order(
                symbol=grid_config['symbol'],
                size=order_size,
                side=new_side,
                price=replacement_price,
                client_order_id=client_order_id
            )
            
            if success:
                order_data = result['order']
                order_data['grid_level_index'] = replacement_level_idx
                order_data['strategy_id'] = strategy_id
                order_data['grid_price'] = replacement_price
                
                self.active_orders[strategy_id][order_data['orderId']] = order_data
                
                # Update grid hashmap
                self.grid_levels[strategy_id][replacement_price]['order'] = order_data['orderId']
                self.grid_levels[strategy_id][replacement_price]['side'] = new_side
                self.grid_levels[strategy_id][replacement_price]['status'] = 'active'
                
                self.logger.info(f" Placed replacement {new_side} order at grid level ${replacement_price} "
                               f"after {executed_side} execution at ${executed_grid_price}")
                
                # Log grid status
                active_count = len(self.active_orders.get(strategy_id, {}))
                target_count = grid_config['grid_levels'] - 1
                self.logger.info(f" Grid status: {active_count}/{target_count} active orders")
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
            
            # Cancel all active orders
            cancelled = []
            failed = []
            
            active_orders = self.active_orders.get(strategy_id, {})
            for order_id, order_data in active_orders.items():
                try:
                    success, result = await self.order_manager.cancel_order(
                        order_id=order_id,
                        symbol=grid_config['symbol']
                    )
                    if success:
                        cancelled.append(order_id)
                    else:
                        failed.append({
                            'order_id': order_id,
                            'error': result.get('error')
                        })
                except Exception as e:
                    failed.append({
                        'order_id': order_id,
                        'error': str(e)
                    })
            
            # Clean up stored data
            if strategy_id in self.grid_configs:
                del self.grid_configs[strategy_id]
            if strategy_id in self.grid_levels:
                del self.grid_levels[strategy_id]
            if strategy_id in self.active_orders:
                del self.active_orders[strategy_id]
            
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
                    'cancelled': cancelled[:10],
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
            if not self.client_manager.is_api_available():
                self.logger.error("API client not available")
                return None
            
            order_api = self.client_manager.get_order_api()
            order_books = await order_api.order_books()
            
            # Find the market for this symbol
            for book in order_books.order_books:
                if book.symbol.upper() == symbol.upper():
                    tick_size = 1 / (10 ** book.supported_price_decimals)
                    
                    return {
                        'market_id': book.market_id,
                        'symbol': book.symbol,
                        'tick_size': tick_size,
                        'min_size': float(book.min_base_amount),
                        'max_leverage': 10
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
    
    def get_grid_status(self, strategy_id: str) -> Dict:
        """Get current status of a grid trading strategy"""
        try:
            config = self.grid_configs.get(strategy_id)
            if not config:
                return {
                    'success': False,
                    'error': 'Strategy not found'
                }
            
            active_orders = self.active_orders.get(strategy_id, {})
            grid_levels = self.grid_levels.get(strategy_id, {})
            
            return {
                'success': True,
                'strategy_id': strategy_id,
                'config': config,
                'grid_levels': len(grid_levels),
                'active_orders': len(active_orders),
                'max_orders': config['grid_levels'] - 1,
                'monitoring': config['market_id'] in self.monitored_markets,
                'websocket_connected': self.ws_connection is not None and not self.ws_connection.closed,
                'order_details': list(active_orders.values())[:5]  # First 5 orders
            }
            
        except Exception as e:
            self.logger.error(f" Failed to get grid status: {e}")
            return {
                'success': False,
                'error': str(e)
            }
    
    def get_grid_hashmap(self, strategy_id: str) -> Dict:
        """Get the grid levels hashmap for monitoring"""
        try:
            grid_levels = self.grid_levels.get(strategy_id)
            if not grid_levels:
                return {
                    'success': False,
                    'error': 'Strategy not found'
                }
            
            return {
                'success': True,
                'strategy_id': strategy_id,
                'grid_levels': dict(grid_levels),
                'total_levels': len(grid_levels)
            }
            
        except Exception as e:
            self.logger.error(f" Failed to get grid hashmap: {e}")
            return {
                'success': False,
                'error': str(e)
            }