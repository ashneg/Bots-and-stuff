"""
Main Lighter service application
"""

import asyncio
from aiohttp import web
from aiohttp_cors import setup as cors_setup, ResourceOptions
from .config import LighterConfig
from .logger import LighterLogger
from .client import LighterClientManager
from .orders import OrderManager, PositionManager
from .handlers import LighterHandlers
from .grid_trading_manager import GridTradingManager
from .grid_trading_manager_v2 import GridTradingManagerV2
from .websocket_manager import WebSocketManager


class LighterService:
    """Main Lighter service application"""
    
    def __init__(self):
        # Initialize configuration
        self.config = LighterConfig()
        
        # Initialize logger
        self.logger_manager = LighterLogger(
            log_level=self.config.log_level,
            log_to_file=self.config.log_to_file,
            service_name='lighter-service'
        )
        self.logger = self.logger_manager.get_logger()
        
        # Initialize components
        self.client_manager = LighterClientManager(self.config, self.logger_manager)
        self.order_manager = OrderManager(self.client_manager, self.config, self.logger_manager)
        self.position_manager = PositionManager(self.order_manager, self.logger_manager)
        
        # Give OrderManager access to PositionManager for intelligent position netting
        self.order_manager.position_manager = self.position_manager
        
        # Initialize WebSocket manager for order book data
        self.ws_manager = WebSocketManager(self.config.base_url, self.logger_manager)
        
        # Initialize grid trading managers (both V1 and V2)
        self.grid_manager = GridTradingManager(self.client_manager, self.order_manager, self.ws_manager)
        self.grid_manager_v2 = GridTradingManagerV2(self.client_manager, self.order_manager, self.ws_manager)
        
        self.handlers = LighterHandlers(
            self.client_manager, 
            self.order_manager, 
            self.position_manager, 
            self.logger_manager,
            self.grid_manager,
            self.grid_manager_v2,
            self.ws_manager
        )
    
    async def initialize(self) -> bool:
        """Initialize the service"""
        try:
            # Log startup information
            self.logger_manager.log_startup_info(self.config.to_dict())
            
            # Validate configuration
            config_valid, config_errors = self.config.validate()
            if not config_valid:
                for error in config_errors:
                    self.logger.error(f" Configuration error: {error}")
                return False
            
            # Initialize clients
            clients_initialized, client_errors = await self.client_manager.initialize()
            if client_errors:
                for error in client_errors:
                    self.logger.warning(f"  Client initialization warning: {error}")
            
            # Start WebSocket manager
            await self.ws_manager.start()
            
            # Subscribe to all available markets
            if self.client_manager.is_api_available():
                order_api = self.client_manager.get_order_api()
                order_books = await order_api.order_books()
                for book in order_books.order_books:
                    self.ws_manager.set_symbol_mapping(book.symbol, book.market_id)
                    await self.ws_manager.subscribe_market(book.market_id)
                    self.logger.info(f" Subscribed to {book.symbol} (market {book.market_id})")
            
            # Log final status
            if self.client_manager.is_authenticated():
                self.logger.info(" SERVICE READY FOR REAL ORDERS")
            else:
                self.logger.error(" Service cannot operate without authentication - signer client required")
                return False
            
            return True
            
        except Exception as e:
            self.logger.error(f" Service initialization failed: {e}")
            return False
    
    def create_app(self) -> web.Application:
        """Create and configure the aiohttp application"""
        app = web.Application()
        
        # Store service components in app for potential access
        app['config'] = self.config
        app['client_manager'] = self.client_manager
        app['order_manager'] = self.order_manager
        app['position_manager'] = self.position_manager
        app['grid_manager'] = self.grid_manager
        app['grid_manager_v2'] = self.grid_manager_v2
        app['ws_manager'] = self.ws_manager
        
        # Setup CORS to allow frontend requests
        cors = cors_setup(app, defaults={
            "*": ResourceOptions(
                allow_credentials=True,
                expose_headers="*",
                allow_headers="*",
                allow_methods="*"
            )
        })
        
        # Add routes
        health_route = app.router.add_get('/health', self.handlers.health)
        status_route = app.router.add_get('/status', self.handlers.status)
        instruments_route = app.router.add_get('/instruments', self.handlers.get_instruments)
        
        # Order routes
        order_route = app.router.add_post('/order', self.handlers.create_order)
        cancel_order_route = app.router.add_post('/cancel-order', self.handlers.cancel_order)
        order_status_route = app.router.add_get('/order/{orderId}', self.handlers.get_order_status)
        
        # Position routes
        position_route = app.router.add_get('/position/{symbol}', self.handlers.get_position)
        close_position_route = app.router.add_post('/position/{symbol}/close', self.handlers.close_position)
        all_positions_route = app.router.add_get('/positions', self.handlers.get_all_positions)
        close_all_positions_route = app.router.add_post('/positions/close-all', self.handlers.close_all_positions)
        
        # Order book route
        order_book_route = app.router.add_get('/orderbook/{symbol}', self.handlers.get_order_book)
        
        # Market maker routes
        market_maker_route = app.router.add_post('/market-maker/create', self.handlers.create_market_maker_orders)
        get_market_maker_route = app.router.add_get('/market-maker/{strategyId}', self.handlers.get_market_maker_orders)
        cancel_market_maker_route = app.router.add_delete('/market-maker/{strategyId}', self.handlers.cancel_market_maker_orders)
        
        # Grid trading routes
        grid_status_route = app.router.add_get('/grid/{strategyId}/status', self.handlers.get_grid_status)
        grid_stop_route = app.router.add_post('/grid/{strategyId}/stop', self.handlers.stop_grid)
        grid_hashmap_route = app.router.add_get('/grid/{strategyId}/hashmap', self.handlers.get_grid_hashmap)
        
        # Market details route
        market_details_route = app.router.add_get('/market/{symbol}', self.handlers.get_market_details)
        
        # Account info routes
        account_orders_route = app.router.add_get('/account/orders', self.handlers.get_account_orders)
        account_info_route = app.router.add_get('/account/info', self.handlers.get_account_info)
        test_order_route = app.router.add_post('/test-order', self.handlers.test_order)
        
        # Add CORS to all routes
        cors.add(health_route)
        cors.add(status_route)
        cors.add(instruments_route)
        cors.add(order_route)
        cors.add(cancel_order_route)
        cors.add(order_status_route)
        cors.add(position_route)
        cors.add(close_position_route)
        cors.add(all_positions_route)
        cors.add(close_all_positions_route)
        cors.add(order_book_route)
        cors.add(market_maker_route)
        cors.add(get_market_maker_route)
        cors.add(cancel_market_maker_route)
        cors.add(grid_status_route)
        cors.add(grid_stop_route)
        cors.add(grid_hashmap_route)
        cors.add(market_details_route)
        cors.add(account_orders_route)
        cors.add(account_info_route)
        cors.add(test_order_route)
        
        # Add middleware for request logging
        app.middlewares.append(self._create_logging_middleware())
        
        return app
    
    def _create_logging_middleware(self):
        """Create middleware for request logging"""
        logger = self.logger  # Capture logger reference
        
        @web.middleware
        async def logging_middleware(request, handler):
            start_time = asyncio.get_event_loop().time()
            
            try:
                response = await handler(request)
                process_time = asyncio.get_event_loop().time() - start_time
                
                logger.info(f" {request.method} {request.path} - {response.status} - {process_time:.3f}s")
                return response
                
            except Exception as e:
                process_time = asyncio.get_event_loop().time() - start_time
                logger.error(f" {request.method} {request.path} - ERROR: {e} - {process_time:.3f}s")
                raise
        
        return logging_middleware
    
    async def run(self):
        """Run the service"""
        # Initialize service
        if not await self.initialize():
            self.logger.error(" Service initialization failed")
            return
        
        # Create application
        app = self.create_app()
        
        # Start server
        try:
            runner = web.AppRunner(app)
            await runner.setup()
            
            site = web.TCPSite(runner, '0.0.0.0', self.config.port)
            await site.start()
            
            self.logger.info(f" Service started successfully on http://0.0.0.0:{self.config.port}")
            
            # Keep running
            try:
                await asyncio.Event().wait()
            except KeyboardInterrupt:
                self.logger.info(" Service shutdown requested")
            finally:
                await runner.cleanup()
                self.logger.info(" Service shutdown complete")
                
        except Exception as e:
            self.logger.error(f" Failed to start service: {e}")
            raise


async def main():
    """Main entry point"""
    service = LighterService()
    await service.run()


if __name__ == '__main__':
    asyncio.run(main())