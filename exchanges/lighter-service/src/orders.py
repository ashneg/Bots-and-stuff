"""
Order management and execution logic
"""

import time
from datetime import datetime
from typing import Dict, Optional, Tuple, Any
import lighter
from .config import LighterConfig
from .logger import LighterLogger
from .client import LighterClientManager


class OrderManager:
    """Handles order creation, execution, and management"""
    
    def __init__(self, client_manager: LighterClientManager, config: LighterConfig, logger: LighterLogger):
        self.client_manager = client_manager
        self.config = config
        self.logger = logger.get_logger()
        
        # No hardcoded fallback prices - always fetch from API
        # If API fails, we should fail the order rather than use stale prices
        
        # Slippage tolerance for market orders
        self.market_order_slippage = 0.001  # 0.1% slippage tolerance - closer to mid price
    
    async def create_limit_order(self, symbol: str, size: float, side: str, price: float, client_order_id: Optional[str] = None) -> Tuple[bool, Dict[str, Any]]:
        """Create a limit order"""
        try:
            self.logger.info(f" Creating {side} LIMIT order: {size} {symbol} @ ${price} (client_id: {client_order_id})")
            
            # Validate inputs
            validation_error = self._validate_order_inputs(symbol, size, side)
            if validation_error:
                return False, {'error': validation_error}
            
            if price <= 0:
                return False, {'error': 'Price must be positive for limit orders'}
            
            # Check if we can execute real orders
            if not self.client_manager.is_authenticated():
                self.logger.error(" Cannot create orders without authentication")
                return False, {'error': 'Order creation requires authenticated signer client'}
            
            # Get market information
            market_info_result = await self._get_market_info(symbol)
            if not market_info_result['success']:
                return False, market_info_result
            
            market = market_info_result['market']
            
            # Validate order size
            size_validation = self._validate_order_size(size, market)
            if not size_validation['valid']:
                return False, {'error': size_validation['error']}
            
            # Execute the limit order
            return await self._execute_limit_order(symbol, size, side, price, market)
            
        except Exception as e:
            self.logger.error(f" Failed to create limit order: {e}")
            return False, {'error': f'Limit order creation failed: {str(e)}'}
    
    async def create_market_order(self, symbol: str, size: float, side: str, reduce_only: bool = False) -> Tuple[bool, Dict[str, Any]]:
        """
        Create a market order with optional reduce_only flag and intelligent position netting
        @param symbol: Trading pair symbol (e.g., 'SOL')
        @param size: Order size 
        @param side: 'buy' or 'sell'
        @param reduce_only: If True, order can only reduce existing position, not create new one
        @returns: Tuple of (success, result_dict)
        """
        try:
            self.logger.info(f" Creating {side} order: {size} {symbol}{' (reduce_only)' if reduce_only else ''}")
            
            # Validate inputs
            validation_error = self._validate_order_inputs(symbol, size, side)
            if validation_error:
                return False, {'error': validation_error}
            
            # Check if we can execute real orders
            if not self.client_manager.is_authenticated():
                self.logger.error(" Cannot create orders without authentication")
                return False, {'error': 'Order creation requires authenticated signer client'}
            
            # INTELLIGENT POSITION NETTING: Check for existing opposite positions
            if not reduce_only:
                existing_position = await self._check_existing_position(symbol, side, size)
                if existing_position:
                    # If we have an opposite position, automatically use reduce_only
                    reduce_only = True
                    self.logger.info(f" Auto-detected opposite position - using reduce_only=True")
            
            # Get market information
            market_info_result = await self._get_market_info(symbol)
            if not market_info_result['success']:
                return False, market_info_result
            
            market = market_info_result['market']
            
            # Validate order size
            size_validation = self._validate_order_size(size, market)
            if not size_validation['valid']:
                return False, {'error': size_validation['error']}
            
            # Execute the order
            return await self._execute_market_order(symbol, size, side, market, reduce_only)
            
        except Exception as e:
            self.logger.error(f" Failed to create market order: {e}")
            return False, {'error': f'Order creation failed: {str(e)}'}
    
    def _validate_order_inputs(self, symbol: str, size: float, side: str) -> Optional[str]:
        """Validate order input parameters"""
        if not symbol:
            return "Symbol is required"
        
        if size <= 0:
            return "Size must be positive"
        
        if side.lower() not in ['buy', 'sell']:
            return "Side must be 'buy' or 'sell'"
        
        return None
    
    async def _check_existing_position(self, symbol: str, side: str, size: float) -> bool:
        """
        Check if there's an existing opposite position that this order would close/reduce
        @param symbol: Trading pair symbol
        @param side: Order side ('buy' or 'sell')
        @param size: Order size
        @returns: True if opposite position exists and order should use reduce_only
        """
        try:
            # Check if we have access to position manager
            if not hasattr(self, 'position_manager') or self.position_manager is None:
                self.logger.warning(" No position manager available for position checking")
                return False
            
            # Check position manager's positions
            if symbol in self.position_manager.positions:
                existing_position = self.position_manager.positions[symbol]
                if existing_position['size'] > 0:
                    position_side = existing_position['side']
                    # Determine if this order is opposite to existing position
                    if (side == 'sell' and position_side == 'long') or (side == 'buy' and position_side == 'short'):
                        self.logger.info(f" Found opposite position: {position_side} {existing_position['size']} vs {side} {size}")
                        self.logger.info(f" Will use reduce_only=true to close/reduce position")
                        return True
            
            self.logger.info(f" No opposite position found for {side} {size} {symbol}")
            return False
            
        except Exception as e:
            self.logger.error(f" Error checking existing position: {e}")
            return False
    
    async def _get_current_market_price(self, symbol: str, market) -> Optional[int]:
        """
        Fetch current market price from Lighter API
        @param symbol: Trading pair symbol (e.g., 'SOL')
        @param market: Market information object
        @returns: Current price in market decimals or None if failed
        """
        try:
            import aiohttp
            import json
            
            # Lighter API endpoint for market data
            url = f"https://mainnet.zklighter.elliot.ai/api/v1/candlesticks"
            
            # Get current timestamp (Unix time in seconds)
            current_time = int(time.time())
            start_time = current_time - 200  # 200 seconds ago
            
            # Try to get recent price data
            params = {
                'market_id': market.market_id,
                'resolution': '1m',  # 1 minute candles
                'start_timestamp': start_time,
                'end_timestamp': current_time,
                'count_back': 1,  # Just get the latest candle
                'set_timestamp_to_end': 'true'  # As string, not boolean
            }
            
            async with aiohttp.ClientSession() as session:
                async with session.get(url, params=params) as response:
                    self.logger.info(f" Candlesticks API request: {url} with params: {params}")
                    if response.status == 200:
                        data = await response.json()
                        self.logger.info(f" Candlesticks API response: {data}")
                        
                        # Check if response has candlesticks array
                        candlesticks = data.get('candlesticks', [])
                        if candlesticks and len(candlesticks) > 0:
                            # Get the close price from the latest candle (last in array)
                            latest_candle = candlesticks[-1]  # Last candle is the most recent
                            close_price = float(latest_candle.get('close', 0))
                            
                            # Convert to market decimals
                            price_in_decimals = int(close_price * (10 ** market.supported_price_decimals))
                            
                            self.logger.info(f" Fetched current market price for {symbol}: ${close_price}")
                            return price_in_decimals
            
            # If candlesticks fail, try order book
            orderbook_url = f"https://mainnet.zklighter.elliot.ai/api/v1/orderBook/{market.market_id}"
            
            async with aiohttp.ClientSession() as session:
                async with session.get(orderbook_url) as response:
                    if response.status == 200:
                        orderbook = await response.json()
                        
                        # Get mid price from order book
                        best_bid = float(orderbook.get('best_bid_price', 0))
                        best_ask = float(orderbook.get('best_ask_price', 0))
                        
                        if best_bid > 0 and best_ask > 0:
                            mid_price = (best_bid + best_ask) / 2
                            price_in_decimals = int(mid_price * (10 ** market.supported_price_decimals))
                            
                            self.logger.info(f" Using orderbook mid price for {symbol}: ${mid_price}")
                            return price_in_decimals
            
            self.logger.warning(f" Could not fetch current price for {symbol}")
            return None
            
        except Exception as e:
            self.logger.error(f" Error fetching market price: {e}")
            return None
    
    async def _get_market_info(self, symbol: str) -> Dict[str, Any]:
        """Get market information for a symbol"""
        try:
            if not self.client_manager.is_api_available():
                return {'success': False, 'error': 'API client not available'}
            
            order_api = self.client_manager.get_order_api()
            order_books = await order_api.order_books()
            
            for book in order_books.order_books:
                if book.symbol == symbol:
                    return {'success': True, 'market': book}
            
            return {'success': False, 'error': f'Market {symbol} not found'}
            
        except Exception as e:
            self.logger.error(f" Failed to get market info: {e}")
            return {'success': False, 'error': f'Failed to get market information: {str(e)}'}
    
    def _validate_order_size(self, size: float, market) -> Dict[str, Any]:
        """Validate order size against market requirements"""
        min_size = float(market.min_base_amount)
        if size < min_size:
            return {
                'valid': False,
                'error': f'Order size {size} below minimum {min_size} {market.symbol}'
            }
        
        return {'valid': True}
    
    async def _execute_limit_order(self, symbol: str, size: float, side: str, price: float, market) -> Tuple[bool, Dict[str, Any]]:
        """Execute a real limit order (based on create_cancel_order.py example)"""
        try:
            # Import lighter enums for order types
            import lighter
            
            # Calculate order parameters
            decimals = market.supported_size_decimals
            price_decimals = market.supported_price_decimals
            base_amount = int(size * (10 ** decimals))
            order_price = int(price * (10 ** price_decimals))
            client_order_index = int(time.time() * 1000) % 2**32
            
            self.logger.info(f" Executing LIMIT order details:")
            self.logger.info(f"   Market ID: {market.market_id}")
            self.logger.info(f"   Client Order Index: {client_order_index}")
            self.logger.info(f"   Base Amount: {base_amount}")
            self.logger.info(f"   Order Price: {order_price}")
            self.logger.info(f"   Is Ask: {side == 'sell'}")
            self.logger.info(f"   Order Type: LIMIT")
            
            # Execute the limit order (based on lighter-python SDK example)
            tx, tx_hash, err = await self.client_manager.signer_client.create_order(
                market_index=market.market_id,
                client_order_index=client_order_index,
                base_amount=base_amount,
                price=order_price,
                is_ask=(side == 'sell'),
                order_type=lighter.SignerClient.ORDER_TYPE_LIMIT,  # Use LIMIT order type
                time_in_force=lighter.SignerClient.ORDER_TIME_IN_FORCE_GOOD_TILL_TIME,  # Good Till Time
                reduce_only=0,  # Allow position opening
                trigger_price=0  # No trigger price
            )
            
            # Log the transaction details
            self.logger.info(f" Transaction result: tx={tx}, tx_hash={tx_hash}, err={err}")
            
            # Check for errors
            if err is not None:
                self.logger.error(f" Failed to create limit order: {err}")
                return False, {'error': str(err)}
            
            # Create order response
            order_id = f"{market.market_id}_{client_order_index}"
            human_readable_price = price
            
            order_data = {
                'orderId': order_id,
                'symbol': symbol,
                'marketId': market.market_id,
                'side': side,
                'size': size,
                'type': 'limit',
                'price': human_readable_price,
                'status': 'pending',  # Limit orders start as pending
                'timestamp': datetime.now().isoformat(),
                'transaction': str(tx) if tx else None,
                'transactionHash': str(tx_hash) if tx_hash else None,
                'avgExecutionPrice': 0,  # Will be updated when filled
                'filledSize': 0,  # Will be updated when filled
                'remainingSize': size,  # Initially all remaining
                'isSimulated': False,
                'timeInForce': 'GTC',
                'orderType': 'limit'
            }
            
            self.logger.info(f" Real LIMIT order created successfully: {order_id}")
            return True, {'order': order_data}
            
        except Exception as e:
            self.logger.error(f" Failed to execute limit order: {e}")
            return False, {'error': f'Limit order execution failed: {str(e)}'}
    
    async def _execute_market_order(self, symbol: str, size: float, side: str, market, reduce_only: bool = False) -> Tuple[bool, Dict[str, Any]]:
        """
        Execute a real market order with optional reduce_only flag
        @param symbol: Trading pair symbol
        @param size: Order size
        @param side: 'buy' or 'sell'  
        @param market: Market information object
        @param reduce_only: If True, order can only reduce existing position
        @returns: Tuple of (success, result_dict)
        """
        try:
            # Calculate order parameters
            decimals = market.supported_size_decimals
            base_amount = int(size * (10 ** decimals))
            client_order_index = int(time.time() * 1000) % 2**32
            
            # Get current market price dynamically
            current_price = await self._get_current_market_price(symbol, market)
            if current_price is None:
                # No fallback - fail the order if we can't get current price
                self.logger.error(f" Cannot execute order without current market price for {symbol}")
                return False, {'error': f'Failed to fetch current market price for {symbol}. Cannot execute order with stale prices.'}
            
            # Calculate execution price with proper slippage
            if side == 'sell':
                price = int(current_price * (1 - self.market_order_slippage))  # 0.1% below market
            else:
                price = int(current_price * (1 + self.market_order_slippage))  # 0.1% above market
            
            self.logger.info(f" Market price for {symbol}: ${current_price / (10 ** market.supported_price_decimals):.6f}")
            self.logger.info(f" Execution price with {self.market_order_slippage*100}% slippage: ${price / (10 ** market.supported_price_decimals):.6f}")
            
            self.logger.info(f" Executing order details:")
            self.logger.info(f"   Market ID: {market.market_id}")
            self.logger.info(f"   Client Order Index: {client_order_index}")
            self.logger.info(f"   Base Amount: {base_amount}")
            self.logger.info(f"   Price: {price}")
            self.logger.info(f"   Is Ask: {side == 'sell'}")
            self.logger.info(f"   Reduce Only: {reduce_only}")
            
            # Execute the market order with reduce_only flag
            tx = await self.client_manager.signer_client.create_market_order(
                market_index=market.market_id,
                client_order_index=client_order_index,
                base_amount=base_amount,
                avg_execution_price=price,
                is_ask=(side == 'sell'),
                reduce_only=reduce_only  # Pass reduce_only to Lighter SDK
            )
            
            # Create order response
            order_id = f"{market.market_id}_{client_order_index}"
            human_readable_price = price / (10 ** market.supported_price_decimals)
            
            order_data = {
                'orderId': order_id,
                'symbol': symbol,
                'marketId': market.market_id,
                'side': side,
                'size': size,
                'type': 'market',
                'price': human_readable_price,
                'status': 'filled',
                'timestamp': datetime.now().isoformat(),
                'transaction': str(tx),
                'transactionHash': str(tx),
                'avgExecutionPrice': human_readable_price,
                'isSimulated': False
            }
            
            self.logger.info(f" Real order executed successfully: {order_id}")
            return True, {'order': order_data}
            
        except Exception as e:
            self.logger.error(f" Failed to execute market order: {e}")
            return False, {'error': f'Order execution failed: {str(e)}'}
    
    async def cancel_order(self, order_id: str, symbol: str) -> Tuple[bool, Dict[str, Any]]:
        """Cancel a limit order (based on create_cancel_order.py example)"""
        try:
            self.logger.info(f" Cancelling order: {order_id} for {symbol}")
            
            # Check if we can execute cancellations
            if not self.client_manager.is_authenticated():
                self.logger.error(" Cannot cancel orders without authentication")
                return False, {'error': 'Order cancellation requires authenticated signer client'}
            
            # Get market information
            market_info_result = await self._get_market_info(symbol)
            if not market_info_result['success']:
                return False, market_info_result
            
            market = market_info_result['market']
            
            # Parse order ID to get client_order_index
            # Order ID format: "{market_id}_{client_order_index}"
            try:
                parts = order_id.split('_')
                if len(parts) != 2:
                    return False, {'error': 'Invalid order ID format'}
                
                market_id = int(parts[0])
                client_order_index = int(parts[1])
                
                if market_id != market.market_id:
                    return False, {'error': f'Order market ID {market_id} does not match symbol market {market.market_id}'}
                
            except ValueError:
                return False, {'error': 'Invalid order ID format - cannot parse market or order index'}
            
            self.logger.info(f" Cancelling order details:")
            self.logger.info(f"   Market ID: {market_id}")
            self.logger.info(f"   Order Index: {client_order_index}")
            
            # Execute the order cancellation (based on lighter-python SDK example)
            tx = await self.client_manager.signer_client.cancel_order(
                market_index=market_id,
                order_index=client_order_index
            )
            
            cancel_data = {
                'orderId': order_id,
                'symbol': symbol,
                'marketId': market_id,
                'status': 'cancelled',
                'timestamp': datetime.now().isoformat(),
                'transaction': str(tx),
                'transactionHash': str(tx)
            }
            
            self.logger.info(f" Order cancelled successfully: {order_id}")
            return True, {'cancellation': cancel_data}
            
        except Exception as e:
            self.logger.error(f" Failed to cancel order: {e}")
            return False, {'error': f'Order cancellation failed: {str(e)}'}


class PositionManager:
    """Manages position tracking and closure"""
    
    def __init__(self, order_manager: OrderManager, logger: LighterLogger):
        self.order_manager = order_manager
        self.logger = logger.get_logger()
        self.positions: Dict[str, Dict[str, Any]] = {}
        # Store reference to client manager for accessing AccountApi
        self.client_manager = order_manager.client_manager
    
    def update_position(self, symbol: str, size: float, side: str):
        """
        Update position tracking after an order with intelligent position netting
        @param symbol: Trading pair symbol
        @param size: Order size
        @param side: Order side ('buy' or 'sell')
        """
        self.logger.info(f" Updating position: {symbol} {side} {size}")
        
        if symbol not in self.positions:
            # No existing position - create new
            position_side = 'long' if side == 'buy' else 'short'
            self.positions[symbol] = {'size': size, 'side': position_side}
            self.logger.info(f" Created new {position_side} position: {symbol} {size}")
        else:
            # Existing position - handle netting
            existing = self.positions[symbol]
            existing_side = existing['side']
            existing_size = existing['size']
            
            order_side = 'long' if side == 'buy' else 'short'
            
            if existing_side == order_side:
                # Same side - increase position
                self.positions[symbol]['size'] += size
                self.logger.info(f" Increased {existing_side} position: {symbol} {existing_size} + {size} = {self.positions[symbol]['size']}")
            else:
                # Opposite side - reduce/close/flip position
                if existing_size > size:
                    # Reduce position
                    self.positions[symbol]['size'] = existing_size - size
                    self.logger.info(f" Reduced {existing_side} position: {symbol} {existing_size} - {size} = {self.positions[symbol]['size']}")
                elif existing_size == size:
                    # Close position completely
                    del self.positions[symbol]
                    self.logger.info(f" Closed position: {symbol} ({existing_side} {existing_size} fully closed by {order_side} {size})")
                else:
                    # Flip position to opposite side
                    new_size = size - existing_size
                    self.positions[symbol] = {'size': new_size, 'side': order_side}
                    self.logger.info(f" Flipped position: {symbol} from {existing_side} {existing_size} to {order_side} {new_size}")
        
        # Log final position state
        if symbol in self.positions:
            final_pos = self.positions[symbol]
            self.logger.info(f" Final position: {symbol} {final_pos['side']} {final_pos['size']}")
        else:
            self.logger.info(f" Final position: {symbol} CLOSED")
    
    async def get_positions(self) -> list[Dict[str, Any]]:
        """Get all open positions (both local tracking and real positions from Lighter API)"""
        try:
            all_positions = []
            
            # First, get real positions from Lighter API
            try:
                real_positions = await self._get_real_positions_from_lighter()
                if real_positions:
                    all_positions.extend(real_positions)
                    self.logger.info(f" Added {len(real_positions)} real positions from Lighter API")
            except Exception as real_pos_error:
                self.logger.warning(f"Failed to get real positions, using local tracking only: {real_pos_error}")
            
            # Add locally tracked positions (if they don't conflict with real positions)
            real_symbols = {pos['symbol'] for pos in all_positions}
            
            for symbol, data in self.positions.items():
                if data['size'] > 0 and symbol not in real_symbols:
                    local_position = {
                        'symbol': symbol,
                        'side': data['side'],
                        'size': data['size'],
                        'entryPrice': 0,  # Would need to track this properly
                        'markPrice': 0,   # Would fetch current price
                        'unrealizedPnl': 0,
                        'source': 'local_tracking'
                    }
                    all_positions.append(local_position)
                    self.logger.info(f" Added local position: {symbol} {data['side']} {data['size']}")
            
            self.logger.info(f" Total positions returned: {len(all_positions)}")
            return all_positions
            
        except Exception as e:
            self.logger.error(f" Error getting positions: {e}")
            # Fallback to local positions only
            positions = []
            for symbol, data in self.positions.items():
                if data['size'] > 0:
                    positions.append({
                        'symbol': symbol,
                        'side': data['side'],
                        'size': data['size'],
                        'entryPrice': 0,
                        'markPrice': 0,
                        'unrealizedPnl': 0,
                        'source': 'local_tracking_fallback'
                    })
            return positions
    
    async def close_position(self, symbol: str) -> Tuple[bool, Dict[str, Any]]:
        """Close a position by creating an opposite order"""
        try:
            self.logger.info(f" Attempting to close position for {symbol}")
            
            # First, try to get real positions from Lighter API if available
            real_positions = await self._get_real_positions_from_lighter(symbol)
            
            if real_positions:
                # Close real position from Lighter
                self.logger.info(f" Found real position to close: {real_positions[0]}")
                return await self._close_real_lighter_position(symbol, real_positions[0])
            
            # Fallback to local position tracking
            if symbol not in self.positions:
                self.logger.warning(f"No position found for {symbol} in local tracking or Lighter API")
                return False, {'error': f'No open position found for {symbol}'}
            
            position = self.positions[symbol]
            opposite_side = 'buy' if position['side'] == 'short' else 'sell'
            
            self.logger.info(f" Closing local tracked position: {symbol} {position['side']} {position['size']} -> {opposite_side}")
            
            # Create closing order with reduce_only=True to ensure it only closes existing position
            success, result = await self.order_manager.create_market_order(
                symbol=symbol,
                size=position['size'],
                side=opposite_side,
                reduce_only=True  # This ensures we only reduce existing position, not create new one
            )
            
            if success:
                # Clear the position
                del self.positions[symbol]
                self.logger.info(f" Position closed: {symbol}")
            
            return success, result
            
        except Exception as e:
            self.logger.error(f" Failed to close position for {symbol}: {e}")
            return False, {'error': f'Position closure failed: {str(e)}'}
    
    async def _get_real_positions_from_lighter(self, symbol: str = None) -> list:
        """Get real positions from Lighter API using AccountApi"""
        try:
            self.logger.info(f" Fetching real positions from Lighter API{' for ' + symbol if symbol else ''}")
            
            # Check if we have authenticated access and account API
            if not self.client_manager.is_authenticated() or not self.client_manager.is_api_available():
                self.logger.warning(" No authenticated access or API unavailable - cannot fetch real positions")
                return []
            
            account_api = self.client_manager.get_account_api()
            if not account_api:
                self.logger.warning(" AccountApi not available")
                return []
            
            # Get account index from config
            account_index = self.client_manager.config.account_index
            self.logger.info(f" Fetching account details for account_index: {account_index}")
            
            # Fetch account details which includes position information
            account_details = await account_api.account("account", account_index)
            
            if not account_details or not hasattr(account_details, 'account'):
                self.logger.warning(" No account details returned from Lighter API")
                return []
            
            account = account_details.account
            if not hasattr(account, 'positions') or not account.positions:
                self.logger.info(" No positions found in account")
                return []
            
            real_positions = []
            
            # Transform Lighter position data to our format
            for lighter_position in account.positions:
                try:
                    # Skip positions with zero size
                    position_size = float(lighter_position.position or 0)
                    if position_size == 0:
                        continue
                    
                    # Filter by symbol if specified
                    if symbol and lighter_position.symbol != symbol:
                        continue
                    
                    # Determine position side based on size sign
                    position_side = 'long' if position_size > 0 else 'short'
                    abs_size = abs(position_size)
                    
                    # Calculate derived values
                    entry_price = float(lighter_position.avg_entry_price or 0)
                    position_value = float(lighter_position.position_value or 0)
                    unrealized_pnl = float(lighter_position.unrealized_pnl or 0)
                    
                    position_data = {
                        'symbol': lighter_position.symbol,
                        'side': position_side,
                        'size': abs_size,
                        'entryPrice': entry_price,
                        'markPrice': position_value / abs_size if abs_size > 0 else 0,
                        'unrealizedPnl': unrealized_pnl,
                        'positionValue': position_value,
                        'marketId': lighter_position.market_id,
                        'source': 'lighter_api',
                        'openOrderCount': lighter_position.open_order_count or 0,
                        'pendingOrderCount': lighter_position.pending_order_count or 0,
                        'realizedPnl': float(lighter_position.realized_pnl or 0),
                        'initialMarginFraction': float(lighter_position.initial_margin_fraction or 0),
                    }
                    
                    real_positions.append(position_data)
                    self.logger.info(f" Found real position: {lighter_position.symbol} {position_side} {abs_size}")
                    
                except Exception as pos_error:
                    self.logger.error(f" Error parsing position data for {getattr(lighter_position, 'symbol', 'unknown')}: {pos_error}")
                    continue
            
            self.logger.info(f" Retrieved {len(real_positions)} real positions from Lighter API")
            return real_positions
            
        except Exception as e:
            self.logger.error(f" Failed to get real positions from Lighter API: {e}")
            # Log more details about the error for debugging
            import traceback
            self.logger.error(f"Full error traceback: {traceback.format_exc()}")
            return []
    
    async def _close_real_lighter_position(self, symbol: str, position: Dict[str, Any]) -> Tuple[bool, Dict[str, Any]]:
        """Close a real position from Lighter API"""
        try:
            self.logger.info(f" Closing real Lighter position: {symbol}")
            
            # Determine opposite side to close the position
            opposite_side = 'buy' if position.get('side') == 'short' else 'sell'
            position_size = position.get('size', 0)
            
            # Create market order to close the position with reduce_only=True
            success, result = await self.order_manager.create_market_order(
                symbol=symbol,
                size=position_size,
                side=opposite_side,
                reduce_only=True  # This ensures we only reduce existing position, not create new one
            )
            
            if success:
                self.logger.info(f" Real Lighter position closed: {symbol}")
                return True, {
                    'order': result.get('order'),
                    'closedPosition': position,
                    'action': 'position_closed',
                    'closingOrder': {
                        'side': opposite_side,
                        'size': position_size,
                        'type': 'market'
                    }
                }
            
            return success, result
            
        except Exception as e:
            self.logger.error(f" Failed to close real Lighter position: {e}")
            return False, {'error': f'Real position closure failed: {str(e)}'}
    
    async def get_all_positions(self) -> Tuple[bool, Dict[str, Any]]:
        """Get all positions (both local and real from Lighter API)"""
        try:
            # Use the updated get_positions method which handles both real and local positions
            positions = await self.get_positions()
            
            return True, {'positions': positions}
            
        except Exception as e:
            self.logger.error(f" Failed to get all positions: {e}")
            return False, {'error': f'Failed to retrieve positions: {str(e)}'}
    
    def add_position_from_order(self, symbol: str, order_data: Dict[str, Any]):
        """Add position tracking from order data"""
        try:
            side = order_data.get('side')
            size = order_data.get('size', 0)
            
            if side and size > 0:
                if symbol not in self.positions:
                    self.positions[symbol] = {'size': 0, 'side': side}
                
                if side == self.positions[symbol]['side']:
                    # Increase position
                    self.positions[symbol]['size'] += size
                else:
                    # Reduce or flip position
                    if self.positions[symbol]['size'] > size:
                        self.positions[symbol]['size'] -= size
                    elif self.positions[symbol]['size'] == size:
                        # Position fully closed
                        del self.positions[symbol]
                    else:
                        # Position flipped
                        self.positions[symbol]['size'] = size - self.positions[symbol]['size']
                        self.positions[symbol]['side'] = side
                
                self.logger.info(f" Position updated from order: {symbol} {self.positions.get(symbol, 'closed')}")
            
        except Exception as e:
            self.logger.error(f" Failed to update position from order: {e}")