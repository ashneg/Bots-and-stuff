"""
HTTP request handlers for the Lighter service
"""

from datetime import datetime
from aiohttp import web
import lighter
from .client import LighterClientManager as ClientManager
from .orders import OrderManager, PositionManager
from .logger import LighterLogger
from .grid_trading_manager import GridTradingManager
from .grid_trading_manager_v2 import GridTradingManagerV2
from .websocket_manager import WebSocketManager


class LighterHandlers:
    """HTTP request handlers for Lighter service endpoints"""
    
    def __init__(self, client_manager: ClientManager, order_manager: OrderManager, 
                 position_manager: PositionManager, logger: LighterLogger, 
                 grid_manager: GridTradingManager = None, grid_manager_v2: GridTradingManagerV2 = None,
                 ws_manager: WebSocketManager = None):
        self.client_manager = client_manager
        self.order_manager = order_manager
        self.position_manager = position_manager
        self.logger = logger.get_logger()
        self.grid_manager = grid_manager
        self.grid_manager_v2 = grid_manager_v2
        self.ws_manager = ws_manager
    
    async def health(self, request: web.Request) -> web.Response:
        """Health check endpoint"""
        status = self.client_manager.get_status()
        
        return web.json_response({
            'status': 'ok',
            'timestamp': datetime.utcnow().isoformat(),
            'service': 'lighter-service',
            'components': status
        })
    
    async def status(self, request: web.Request) -> web.Response:
        """Get detailed service status"""
        status = self.client_manager.get_status()
        config_status = {
            'api_url': self.client_manager.config.base_url,
            'authenticated': self.client_manager.is_authenticated(),
            'account_index': self.client_manager.config.account_index if self.client_manager.is_authenticated() else None
        }
        
        return web.json_response({
            'service': 'lighter-service',
            'timestamp': datetime.utcnow().isoformat(),
            'components': status,
            'config': config_status
        })
    
    async def get_instruments(self, request: web.Request) -> web.Response:
        """Get all available trading instruments"""
        try:
            if not self.client_manager.is_api_available():
                return web.json_response({
                    'success': False,
                    'error': 'API client not available'
                }, status=503)
            
            order_api = self.client_manager.get_order_api()
            order_books = await order_api.order_books()
            
            instruments = []
            for book in order_books.order_books:
                instruments.append({
                    'id': book.market_id,
                    'symbol': book.symbol,
                    'min_size': float(book.min_base_amount),
                    'tick_size': 1 / (10 ** book.supported_price_decimals),
                    'status': 'active'
                })
            
            return web.json_response({
                'success': True,
                'instruments': instruments
            })
            
        except Exception as e:
            self.logger.error(f" Failed to get instruments: {e}")
            return web.json_response({
                'success': False,
                'error': str(e)
            }, status=500)
    
    async def create_order(self, request: web.Request) -> web.Response:
        """Create a new order"""
        try:
            data = await request.json()
            
            symbol = data.get('symbol')
            side = data.get('side')
            size = data.get('size')
            order_type = data.get('orderType', 'market')
            price = data.get('price')
            
            if not all([symbol, side, size]):
                return web.json_response({
                    'success': False,
                    'error': 'Missing required parameters'
                }, status=400)
            
            # Ensure size is a float
            size = float(size)
            
            if order_type == 'limit':
                if not price:
                    return web.json_response({
                        'success': False,
                        'error': 'Price required for limit orders'
                    }, status=400)
                
                price = float(price)
                success, result = await self.order_manager.create_limit_order(
                    symbol=symbol,
                    side=side,
                    size=size,
                    price=price
                )
            else:
                success, result = await self.order_manager.create_market_order(
                    symbol=symbol,
                    side=side,
                    size=size
                )
            
            return web.json_response({
                'success': success,
                'order': result.get('order') if success else None,
                'error': result.get('error') if not success else None
            })
            
        except Exception as e:
            self.logger.error(f" Failed to create order: {e}")
            return web.json_response({
                'success': False,
                'error': str(e)
            }, status=500)
    
    async def cancel_order(self, request: web.Request) -> web.Response:
        """Cancel an existing order"""
        try:
            data = await request.json()
            order_id = data.get('orderId')
            symbol = data.get('symbol')
            
            if not order_id:
                return web.json_response({
                    'success': False,
                    'error': 'Order ID required'
                }, status=400)
            
            success, result = await self.order_manager.cancel_order(
                order_id=order_id,
                symbol=symbol
            )
            
            return web.json_response({
                'success': success,
                'result': result
            })
            
        except Exception as e:
            self.logger.error(f" Failed to cancel order: {e}")
            return web.json_response({
                'success': False,
                'error': str(e)
            }, status=500)
    
    async def get_order_status(self, request: web.Request) -> web.Response:
        """Get order status"""
        try:
            order_id = request.match_info.get('orderId')
            
            if not order_id:
                return web.json_response({
                    'success': False,
                    'error': 'Order ID required'
                }, status=400)
            
            symbol = request.query.get('symbol')
            
            success, result = await self.order_manager.get_order_status(
                order_id=order_id,
                symbol=symbol
            )
            
            return web.json_response({
                'success': success,
                'order': result.get('order') if success else None,
                'error': result.get('error') if not success else None
            })
            
        except Exception as e:
            self.logger.error(f" Failed to get order status: {e}")
            return web.json_response({
                'success': False,
                'error': str(e)
            }, status=500)
    
    async def get_position(self, request: web.Request) -> web.Response:
        """Get position for a symbol"""
        try:
            symbol = request.match_info.get('symbol')
            
            if not symbol:
                return web.json_response({
                    'success': False,
                    'error': 'Symbol required'
                }, status=400)
            
            position = await self.position_manager.get_position(symbol)
            
            return web.json_response({
                'success': True,
                'position': position
            })
            
        except Exception as e:
            self.logger.error(f" Failed to get position: {e}")
            return web.json_response({
                'success': False,
                'error': str(e)
            }, status=500)
    
    async def close_position(self, request: web.Request) -> web.Response:
        """Close position for a symbol"""
        try:
            symbol = request.match_info.get('symbol')
            
            if not symbol:
                return web.json_response({
                    'success': False,
                    'error': 'Symbol required'
                }, status=400)
            
            result = await self.position_manager.close_position(symbol)
            
            return web.json_response(result)
            
        except Exception as e:
            self.logger.error(f" Failed to close position: {e}")
            return web.json_response({
                'success': False,
                'error': str(e)
            }, status=500)
    
    async def get_all_positions(self, request: web.Request) -> web.Response:
        """Get all open positions"""
        try:
            positions = await self.position_manager.get_all_positions()
            
            return web.json_response({
                'success': True,
                'positions': positions
            })
            
        except Exception as e:
            self.logger.error(f" Failed to get positions: {e}")
            return web.json_response({
                'success': False,
                'error': str(e)
            }, status=500)
    
    async def close_all_positions(self, request: web.Request) -> web.Response:
        """Close all positions with market orders"""
        try:
            # Extract optional parameters
            data = await request.json() if request.body_exists else {}
            
            # Use natural sizing (maintain exposure) by default
            use_natural_sizing = data.get('useNaturalSizing', True)
            
            self.logger.info(f" Closing all positions with natural_sizing={use_natural_sizing}")
            
            result = await self.position_manager.close_all_positions(
                use_natural_sizing=use_natural_sizing
            )
            
            return web.json_response(result)
            
        except Exception as e:
            self.logger.error(f" Failed to close all positions: {e}")
            return web.json_response({
                'success': False,
                'error': str(e)
            }, status=500)
    
    async def get_order_book(self, request: web.Request) -> web.Response:
        """Get order book for a symbol"""
        try:
            symbol = request.match_info.get('symbol')
            limit = int(request.query.get('limit', 10))
            
            if not symbol:
                return web.json_response({
                    'success': False,
                    'error': 'Symbol required'
                }, status=400)
            
            # Check if we have WebSocket manager available
            if self.ws_manager:
                # Try to get order book from WebSocket cache
                order_book = self.ws_manager.get_order_book(symbol)
                if order_book:
                    # Return cached order book data
                    return web.json_response({
                        'success': True,
                        'symbol': symbol,
                        'bids': order_book['bids'][:limit],
                        'asks': order_book['asks'][:limit],
                        'timestamp': order_book['timestamp'].isoformat(),
                        'source': 'websocket'
                    })
                else:
                    self.logger.warning(f"No WebSocket data available for {symbol}")
            
            # Fallback: Return empty order book with explanation
            # The Lighter REST API doesn't provide order book depth data
            return web.json_response({
                'success': False,
                'symbol': symbol,
                'error': 'Order book data not available. WebSocket connection required for real-time order book.',
                'note': 'Lighter REST API only provides market metadata, not order book depth'
            }, status=503)
            
        except Exception as e:
            self.logger.error(f" Failed to get order book: {e}")
            return web.json_response({
                'success': False,
                'error': str(e)
            }, status=500)
    
    async def create_market_maker_orders(self, request: web.Request) -> web.Response:
        """Create multiple limit orders for market making"""
        try:
            data = await request.json()
            
            # Extract parameters
            strategy_id = data.get('strategyId')
            symbol = data.get('symbol')
            lower_price = data.get('lowerPrice')
            upper_price = data.get('upperPrice')
            liquidity = data.get('liquidity')
            bins = data.get('bins', 10)
            distribution = data.get('distribution', 'linear')
            market_making_type = data.get('marketMakingType', 'standard')
            
            if not all([strategy_id, symbol, lower_price, upper_price, liquidity]):
                return web.json_response({
                    'success': False,
                    'error': 'Missing required parameters'
                }, status=400)
            
            self.logger.info(f" Creating market maker orders: {strategy_id} {symbol} ${lower_price}-${upper_price} bins={bins}")
            
            # Find market details
            market_info = None
            if self.client_manager.is_api_available():
                order_api = self.client_manager.get_order_api()
                order_books = await order_api.order_books()
                
                for book in order_books.order_books:
                    if book.symbol.upper() == symbol.upper():
                        market_info = book
                        break
            
            if not market_info:
                return web.json_response({
                    'success': False,
                    'error': f'Market {symbol} not found'
                }, status=404)
            
            # Calculate order distribution
            orders = []
            
            if market_making_type == 'grid':
                # Check for grid version parameter
                grid_version = data.get('gridVersion', 'v1')
                
                if grid_version == 'v2' and self.grid_manager_v2:
                    # Use V2 grid manager with proper grid bot logic
                    self.logger.info(f" Using GRID BOT V2 with hashmap and proper interval logic")
                    
                    # Optional: pass a manual current price if provided
                    manual_price = data.get('currentPrice')
                    
                    result = await self.grid_manager_v2.create_grid(
                        strategy_id=strategy_id,
                        symbol=symbol,
                        lower_price=lower_price,
                        upper_price=upper_price,
                        grid_levels=bins,
                        total_liquidity=liquidity,
                        current_price=manual_price
                    )
                    
                    if result['success']:
                        # Format response for V2
                        response_data = {
                            'success': True,
                            'message': f'Grid V2 trading started with {result["max_open_orders"]} order intervals',
                            'strategy_id': strategy_id,
                            'placed_orders': result['placed_orders'],
                            'failed_orders': result['failed_orders'],
                            'notification': f' Grid V2 active: {result["grid_levels"]} levels, max {result["max_open_orders"]} open orders',
                            'grid_details': result,
                            'initial_position': result.get('initial_position'),
                            'grid_levels': result.get('grid_levels'),
                            'max_open_orders': result.get('max_open_orders')
                        }
                        
                        if result.get('initial_position', {}).get('side'):
                            response_data['notification'] += f'. Initial {result["initial_position"]["side"]} position: {result["initial_position"]["size"]:.4f} units'
                        
                        return web.json_response(response_data)
                    else:
                        return web.json_response({
                            'success': False,
                            'error': result.get('error', 'Failed to create grid')
                        }, status=500)
                        
                elif self.grid_manager:
                    # Use V1 enhanced grid trading with trade monitoring
                    self.logger.info(f" Using ENHANCED GRID BOT V1 with trade monitoring")
                    
                    result = await self.grid_manager.create_grid(
                        strategy_id=strategy_id,
                        symbol=symbol,
                        lower_price=lower_price,
                        upper_price=upper_price,
                        grid_levels=bins,
                        total_liquidity=liquidity
                    )
                    
                    if result['success']:
                        self.logger.info(f" Grid created with trade monitoring enabled")
                        return web.json_response({
                            'success': True,
                            'message': 'Grid trading started with automatic order placement on trade execution',
                            'strategy_id': strategy_id,
                            'placed_orders': result['placed_orders'],
                            'failed_orders': result['failed_orders'],
                            'notification': ' Grid will automatically place new orders when trades execute. WebSocket monitoring active.',
                            'grid_details': result
                        })
                    else:
                        return web.json_response({
                            'success': False,
                            'error': result.get('error', 'Failed to create grid')
                        }, status=500)
                
                # Fallback to simple grid if manager not available
                price_range = upper_price - lower_price
                price_increment = price_range / (bins - 1)  # -1 to include both boundaries
                liquidity_per_order = liquidity / bins
                
                # Create orders at equal intervals
                for i in range(bins):
                    price = lower_price + (i * price_increment)
                    size = liquidity_per_order / price  # Convert USD to base asset
                    
                    # Determine side based on position in range
                    # Bottom half = buy orders, top half = sell orders
                    side = 'buy' if i < bins // 2 else 'sell'
                    
                    orders.append({
                        'side': side,
                        'price': round(price, 2),  # Round to 2 decimal places
                        'size': size,
                        'type': 'limit',
                        'gridIndex': i  # Track grid position for refilling
                    })
            
            elif market_making_type == 'spread':
                # Create balanced buy/sell orders around mid price
                # Get current order book to find mid price
                order_api = self.client_manager.get_order_api()
                order_book = await order_api.order_book_details(
                    market_id=market_info.market_id
                )
                
                mid_price = (lower_price + upper_price) / 2  # Default
                if order_book and hasattr(order_book, 'bids') and hasattr(order_book, 'asks'):
                    detail = order_book
                    if detail.bids and detail.asks:
                        best_bid = float(detail.bids[0].price)
                        best_ask = float(detail.asks[0].price)
                        mid_price = (best_bid + best_ask) / 2
                
                # Create symmetric orders around mid price
                half_bins = bins // 2
                buy_increment = (mid_price - lower_price) / half_bins
                sell_increment = (upper_price - mid_price) / half_bins
                liquidity_per_order = liquidity / bins
                
                # Buy orders
                for i in range(half_bins):
                    price = mid_price - ((i + 1) * buy_increment)
                    size = liquidity_per_order / price
                    orders.append({
                        'side': 'buy',
                        'price': round(price, 2),
                        'size': size,
                        'type': 'limit'
                    })
                
                # Sell orders
                for i in range(half_bins):
                    price = mid_price + ((i + 1) * sell_increment)
                    size = liquidity_per_order / price
                    orders.append({
                        'side': 'sell',
                        'price': round(price, 2),
                        'size': size,
                        'type': 'limit'
                    })
            
            else:
                # Standard linear distribution
                price_range = upper_price - lower_price
                price_increment = price_range / (bins - 1)
                liquidity_per_order = liquidity / bins
                
                for i in range(bins):
                    price = lower_price + (i * price_increment)
                    size = liquidity_per_order / price
                    
                    # Alternating buy/sell for balanced book
                    side = 'buy' if i % 2 == 0 else 'sell'
                    
                    orders.append({
                        'side': side,
                        'price': round(price, 2),
                        'size': size,
                        'type': 'limit'
                    })
            
            # Place orders
            placed_orders = []
            failed_orders = []
            
            for order in orders:
                try:
                    success, result = await self.order_manager.create_limit_order(
                        symbol=symbol,
                        side=order['side'],
                        size=order['size'],
                        price=order['price'],
                        client_order_id=f"{strategy_id}_mm_{len(placed_orders)}"
                    )
                    
                    if success:
                        placed_orders.append({
                            'order_id': result['order']['orderId'],
                            'side': order['side'],
                            'price': order['price'],
                            'size': order['size'],
                            'gridIndex': order.get('gridIndex')
                        })
                    else:
                        failed_orders.append({
                            'order': order,
                            'error': result.get('error')
                        })
                        
                except Exception as e:
                    failed_orders.append({
                        'order': order,
                        'error': str(e)
                    })
            
            return web.json_response({
                'success': True,
                'strategy_id': strategy_id,
                'placed_orders': placed_orders,
                'failed_orders': failed_orders,
                'summary': {
                    'total_attempted': len(orders),
                    'placed': len(placed_orders),
                    'failed': len(failed_orders),
                    'type': market_making_type,
                    'distribution': distribution
                }
            })
            
        except Exception as e:
            self.logger.error(f" Failed to create market maker orders: {e}")
            return web.json_response({
                'success': False,
                'error': str(e)
            }, status=500)
    
    async def get_market_maker_orders(self, request: web.Request) -> web.Response:
        """Get all orders for a market maker strategy"""
        try:
            strategy_id = request.match_info.get('strategyId')
            
            if not strategy_id:
                return web.json_response({
                    'success': False,
                    'error': 'Strategy ID required'
                }, status=400)
            
            # Get all open orders
            if not self.client_manager.is_authenticated():
                return web.json_response({
                    'success': False,
                    'error': 'Not authenticated'
                }, status=401)
            
            # Get account orders
            account_api = self.client_manager.get_account_api()
            account_details = await account_api.account(
                account_type="index",
                account_index=self.client_manager.config.account_index
            )
            
            strategy_orders = []
            
            if hasattr(account_details, 'account') and account_details.account:
                account = account_details.account
                if hasattr(account, 'positions') and account.positions:
                    for position in account.positions:
                        if hasattr(position, 'open_orders') and position.open_orders:
                            for order in position.open_orders:
                                # Check if this order belongs to the strategy
                                client_order_id = getattr(order, 'client_order_id', '')
                                if strategy_id in str(client_order_id):
                                    strategy_orders.append({
                                        'order_id': order.order_id if hasattr(order, 'order_id') else None,
                                        'market_id': position.market_id if hasattr(position, 'market_id') else None,
                                        'side': order.side if hasattr(order, 'side') else None,
                                        'price': float(order.price) if hasattr(order, 'price') else None,
                                        'size': float(order.size) if hasattr(order, 'size') else None,
                                        'filled_size': float(order.filled_size) if hasattr(order, 'filled_size') else 0,
                                        'status': order.status if hasattr(order, 'status') else 'unknown',
                                        'client_order_id': client_order_id
                                    })
            
            return web.json_response({
                'success': True,
                'strategy_id': strategy_id,
                'orders': strategy_orders,
                'total': len(strategy_orders)
            })
            
        except Exception as e:
            self.logger.error(f" Failed to get market maker orders: {e}")
            return web.json_response({
                'success': False,
                'error': str(e)
            }, status=500)
    
    async def cancel_market_maker_orders(self, request: web.Request) -> web.Response:
        """Cancel all orders for a market maker strategy"""
        try:
            strategy_id = request.match_info.get('strategyId')
            
            if not strategy_id:
                return web.json_response({
                    'success': False,
                    'error': 'Strategy ID required'
                }, status=400)
            
            # Get all strategy orders first
            strategy_orders = []
            
            if self.client_manager.is_authenticated():
                account_api = self.client_manager.get_account_api()
                account_details = await account_api.account(
                    account_type="index",
                    account_index=self.client_manager.config.account_index
                )
                
                if hasattr(account_details, 'account') and account_details.account:
                    account = account_details.account
                    if hasattr(account, 'positions') and account.positions:
                        for position in account.positions:
                            if hasattr(position, 'open_orders') and position.open_orders:
                                for order in position.open_orders:
                                    client_order_id = getattr(order, 'client_order_id', '')
                                    if strategy_id in str(client_order_id):
                                        strategy_orders.append({
                                            'order_id': order.order_id,
                                            'market_id': position.market_id
                                        })
            
            cancelled = []
            failed = []
            
            for order in strategy_orders:
                try:
                    result = await self.order_manager.cancel_order(
                        order_id=order['order_id'],
                        market_id=order['market_id']
                    )
                    
                    if result['success']:
                        cancelled.append(order['order_id'])
                    else:
                        failed.append({
                            'order_id': order['order_id'],
                            'error': result.get('error')
                        })
                except Exception as e:
                    failed.append({
                        'order_id': order['order_id'],
                        'error': str(e)
                    })
            
            return web.json_response({
                'success': True,
                'strategy_id': strategy_id,
                'cancelled_orders': cancelled,
                'failed_cancellations': failed,
                'summary': {
                    'total_found': len(strategy_orders),
                    'cancelled': len(cancelled),
                    'failed': len(failed)
                }
            })
            
        except Exception as e:
            self.logger.error(f" Failed to cancel market maker orders: {e}")
            return web.json_response({
                'success': False,
                'error': str(e)
            }, status=500)
    
    async def get_account_orders(self, request: web.Request) -> web.Response:
        """Get all orders for the current account"""
        try:
            if not self.client_manager.is_authenticated():
                return web.json_response({
                    'success': False,
                    'error': 'Not authenticated'
                }, status=401)
            
            # Get account details with orders
            account_api = self.client_manager.get_account_api()
            account_details = await account_api.account(
                account_type="index",
                account_index=self.client_manager.config.account_index
            )
            
            all_orders = []
            
            if hasattr(account_details, 'account') and account_details.account:
                account = account_details.account
                if hasattr(account, 'positions') and account.positions:
                    for position in account.positions:
                        market_id = position.market_id if hasattr(position, 'market_id') else None
                        symbol = position.symbol if hasattr(position, 'symbol') else 'UNKNOWN'
                        
                        if hasattr(position, 'open_orders') and position.open_orders:
                            for order in position.open_orders:
                                all_orders.append({
                                    'order_id': order.order_id if hasattr(order, 'order_id') else None,
                                    'market_id': market_id,
                                    'symbol': symbol,
                                    'side': order.side if hasattr(order, 'side') else None,
                                    'price': float(order.price) if hasattr(order, 'price') else None,
                                    'size': float(order.size) if hasattr(order, 'size') else None,
                                    'filled_size': float(order.filled_size) if hasattr(order, 'filled_size') else 0,
                                    'status': order.status if hasattr(order, 'status') else 'unknown',
                                    'client_order_id': order.client_order_id if hasattr(order, 'client_order_id') else None,
                                    'timestamp': order.timestamp if hasattr(order, 'timestamp') else None
                                })
            
            return web.json_response({
                'success': True,
                'orders': all_orders,
                'total': len(all_orders)
            })
            
        except Exception as e:
            self.logger.error(f" Failed to get account orders: {e}")
            return web.json_response({
                'success': False,
                'error': str(e)
            }, status=500)
    
    async def get_market_details(self, request: web.Request) -> web.Response:
        """Get detailed market information"""
        try:
            symbol = request.match_info.get('symbol')
            
            if not symbol:
                return web.json_response({
                    'success': False,
                    'error': 'Symbol required'
                }, status=400)
            
            if not self.client_manager.is_api_available():
                return web.json_response({
                    'success': False,
                    'error': 'API client not available'
                }, status=503)
            
            order_api = self.client_manager.get_order_api()
            order_books = await order_api.order_books()
            
            # Find the market
            market_info = None
            for book in order_books.order_books:
                if book.symbol.upper() == symbol.upper():
                    market_info = book
                    break
            
            if not market_info:
                return web.json_response({
                    'success': False,
                    'error': f'Market {symbol} not found'
                }, status=404)
            
            # Get current order book
            order_book = await order_api.order_book_details(
                market_id=market_info.market_id
            )
            
            mid_price = None
            spread = None
            
            if order_book and hasattr(order_book, 'bids') and hasattr(order_book, 'asks'):
                detail = order_book
                if detail.bids and detail.asks:
                    best_bid = float(detail.bids[0].price)
                    best_ask = float(detail.asks[0].price)
                    mid_price = (best_bid + best_ask) / 2
                    spread = best_ask - best_bid
            
            return web.json_response({
                'success': True,
                'market': {
                    'id': market_info.market_id,
                    'symbol': market_info.symbol,
                    'min_size': float(market_info.min_base_amount),
                    'tick_size': 1 / (10 ** market_info.supported_price_decimals),
                    'mid_price': mid_price,
                    'spread': spread,
                    'status': 'active'
                }
            })
            
        except Exception as e:
            self.logger.error(f" Failed to get market details: {e}")
            return web.json_response({
                'success': False,
                'error': str(e)
            }, status=500)
    
    async def get_account_info(self, request: web.Request) -> web.Response:
        """Get account information"""
        try:
            if not self.client_manager.is_authenticated():
                return web.json_response({
                    'success': False,
                    'error': 'Not authenticated'
                }, status=401)
            
            account_api = self.client_manager.get_account_api()
            
            # Get main account info
            account_details = await account_api.account(
                account_type="index",
                account_index=self.client_manager.config.account_index
            )
            
            account_info = None
            if hasattr(account_details, 'account') and account_details.account:
                acc = account_details.account
                account_info = {
                    'account_index': acc.account_index if hasattr(acc, 'account_index') else None,
                    'eth_address': acc.eth_address if hasattr(acc, 'eth_address') else None,
                    'last_seen_timestamp': acc.last_seen_timestamp if hasattr(acc, 'last_seen_timestamp') else None,
                    'positions_count': len(acc.positions) if hasattr(acc, 'positions') and acc.positions else 0
                }
            
            # Get API key info
            api_key_info = None
            try:
                api_keys = await account_api.get_account_api_keys(
                    account_index=self.client_manager.config.account_index
                )
                if hasattr(api_keys, 'api_keys') and api_keys.api_keys:
                    for key in api_keys.api_keys:
                        if hasattr(key, 'index') and key.index == self.client_manager.config.api_key_index:
                            api_key_info = {
                                'index': key.index,
                                'active': key.active if hasattr(key, 'active') else None,
                                'created_at': key.created_at if hasattr(key, 'created_at') else None
                            }
                            break
            except Exception as e:
                self.logger.warning(f" Could not fetch API key info: {e}")
            
            return web.json_response({
                'success': True,
                'account': account_info,
                'api_key': api_key_info,
                'lighter_base_url': self.client_manager.config.base_url
            })
            
        except Exception as e:
            self.logger.error(f" Failed to get account info: {e}")
            return web.json_response({
                'success': False,
                'error': str(e)
            }, status=500)
    
    async def test_order(self, request: web.Request) -> web.Response:
        """Test placing a single limit order"""
        try:
            if not self.client_manager.is_authenticated():
                return web.json_response({
                    'success': False,
                    'error': 'Not authenticated'
                }, status=401)
            
            # Place a test limit order for SOL
            self.logger.info(" Placing test limit order")
            
            success, result = await self.order_manager.create_limit_order(
                symbol='SOL',
                side='buy',
                size=0.1,  # Small size
                price=180.0  # Below market price
            )
            
            return web.json_response({
                'success': success,
                'result': result
            })
            
        except Exception as e:
            self.logger.error(f" Test order failed: {e}")
            return web.json_response({
                'success': False,
                'error': str(e)
            }, status=500)
    
    async def get_grid_status(self, request: web.Request) -> web.Response:
        """Get status of a grid trading strategy"""
        try:
            strategy_id = request.match_info.get('strategyId')
            grid_version = request.query.get('version', 'v1')
            
            if not strategy_id:
                return web.json_response({
                    'success': False,
                    'error': 'Strategy ID required'
                }, status=400)
            
            # Use appropriate grid manager based on version
            if grid_version == 'v2' and self.grid_manager_v2:
                status = self.grid_manager_v2.get_grid_status(strategy_id)
            elif self.grid_manager:
                status = self.grid_manager.get_grid_status(strategy_id)
            else:
                return web.json_response({
                    'success': False,
                    'error': 'Grid manager not available'
                }, status=503)
            
            return web.json_response(status)
            
        except Exception as e:
            self.logger.error(f" Failed to get grid status: {e}")
            return web.json_response({
                'success': False,
                'error': str(e)
            }, status=500)
    
    async def stop_grid(self, request: web.Request) -> web.Response:
        """Stop a grid trading strategy"""
        try:
            strategy_id = request.match_info.get('strategyId')
            data = await request.json() if request.body_exists else {}
            grid_version = data.get('version', 'v1')
            
            if not strategy_id:
                return web.json_response({
                    'success': False,
                    'error': 'Strategy ID required'
                }, status=400)
            
            # Use appropriate grid manager based on version
            if grid_version == 'v2' and self.grid_manager_v2:
                result = await self.grid_manager_v2.stop_grid(strategy_id)
            elif self.grid_manager:
                result = await self.grid_manager.stop_grid(strategy_id)
            else:
                return web.json_response({
                    'success': False,
                    'error': 'Grid manager not available'
                }, status=503)
            
            return web.json_response(result)
            
        except Exception as e:
            self.logger.error(f" Failed to stop grid: {e}")
            return web.json_response({
                'success': False,
                'error': str(e)
            }, status=500)
    
    async def get_grid_hashmap(self, request: web.Request) -> web.Response:
        """Get grid hashmap for V2 grid strategies"""
        try:
            strategy_id = request.match_info.get('strategyId')
            
            if not strategy_id:
                return web.json_response({
                    'success': False,
                    'error': 'Strategy ID required'
                }, status=400)
            
            if not self.grid_manager_v2:
                return web.json_response({
                    'success': False,
                    'error': 'Grid V2 manager not available'
                }, status=503)
            
            hashmap = self.grid_manager_v2.get_grid_hashmap(strategy_id)
            return web.json_response(hashmap)
            
        except Exception as e:
            self.logger.error(f" Failed to get grid hashmap: {e}")
            return web.json_response({
                'success': False,
                'error': str(e)
            }, status=500)