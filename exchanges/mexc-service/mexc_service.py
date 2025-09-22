#!/usr/bin/env python3
"""
MEXC Futures Service with Token-based Bypass Method
Provides REST API interface for MEXC futures trading operations
Uses bypass method from: https://github.com/biberhund/MEXC_Future_Order_API_Maintenance_Bypass
"""

import os
import json
import asyncio
import logging
import time
from datetime import datetime
from typing import Dict, Optional, List
from aiohttp import web, ClientSession
import aiohttp
from dotenv import load_dotenv

# Load environment variables
load_dotenv(os.path.join(os.path.dirname(__file__), '../../../../../.env'))

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger(__name__)

class MEXCService:
    def __init__(self):
        self.base_url = os.getenv('MEXC_API_URL', 'https://contract.mexc.com')
        self.token = os.getenv('MEXC_TOKEN')
        
        # Validate required environment variables
        if not self.token:
            logger.error("CRITICAL: MEXC_TOKEN environment variable not set")
            raise ValueError("MEXC_TOKEN environment variable is required")
        
        # Bypass headers as per the GitHub example with Authorization token
        self.bypass_headers = {
            'Accept': 'application/json, text/plain, */*',
            'Accept-Language': 'en-US,en;q=0.5',
            'Content-Type': 'application/json',
            'Origin': 'https://futures.mexc.com',
            'Referer': 'https://futures.mexc.com/',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Safari/537.36',
            'Authorization': self.token,  # Token-based authorization
            'Cache-Control': 'no-cache',
            'Pragma': 'no-cache',
            'sec-ch-ua': '"Google Chrome";v="119", "Chromium";v="119", "Not?A_Brand";v="24"',
            'sec-ch-ua-mobile': '?0',
            'sec-ch-ua-platform': '"Windows"',
            'Sec-Fetch-Dest': 'empty',
            'Sec-Fetch-Mode': 'cors',
            'Sec-Fetch-Site': 'same-site'
        }
        
        # Store session for connection reuse
        self.session = None
        
        # Cache for contracts
        self.contracts_cache = {}
        self.contracts_cache_time = 0
        self.cache_duration = 300  # 5 minutes
        
        logger.info("=" * 60)
        logger.info("MEXC FUTURES SERVICE INITIALIZATION (Token-based)")
        logger.info("=" * 60)
        logger.info(f"Base URL: {self.base_url}")
        logger.info(f"Token: {' SET (' + self.token[:20] + '...)' if self.token else ' NOT SET'}")
        logger.info("=" * 60)
    
    async def _make_request(self, method: str, endpoint: str, params: dict = None, json_data: dict = None) -> dict:
        """Make request to MEXC API with bypass method"""
        if not self.session:
            self.session = ClientSession()
        
        url = f"{self.base_url}{endpoint}"
        headers = self.bypass_headers.copy()
        
        try:
            if method == 'GET':
                async with self.session.get(url, params=params, headers=headers) as response:
                    text = await response.text()
                    if response.status != 200:
                        logger.error(f"Request failed with status {response.status}: {text}")
                    return json.loads(text) if text else {}
            elif method == 'POST':
                async with self.session.post(url, json=json_data, headers=headers) as response:
                    text = await response.text()
                    if response.status != 200:
                        logger.error(f"Request failed with status {response.status}: {text}")
                    return json.loads(text) if text else {}
            elif method == 'DELETE':
                async with self.session.delete(url, params=params, headers=headers) as response:
                    text = await response.text()
                    if response.status != 200:
                        logger.error(f"Request failed with status {response.status}: {text}")
                    return json.loads(text) if text else {}
        except Exception as e:
            logger.error(f"Request failed: {e}")
            raise
    
    async def get_server_time(self, request):
        """Get MEXC server time"""
        try:
            result = await self._make_request('GET', '/api/v1/contract/ping')
            
            return web.json_response({
                'success': True,
                'serverTime': result.get('data', int(time.time() * 1000))
            })
        except Exception as e:
            logger.error(f"Failed to get server time: {e}")
            return web.json_response({
                'success': False,
                'error': str(e)
            }, status=500)
    
    async def search_instruments(self, request):
        """Search for futures instruments"""
        try:
            data = await request.json()
            search_query = data.get('query', '').upper()
            
            # Get contracts from cache or fetch new
            current_time = time.time()
            if not self.contracts_cache or (current_time - self.contracts_cache_time) > self.cache_duration:
                # Fetch all contracts
                result = await self._make_request('GET', '/api/v1/contract/detail')
                
                if result.get('success'):
                    self.contracts_cache = result.get('data', [])
                    self.contracts_cache_time = current_time
                    logger.info(f"Refreshed contracts cache: {len(self.contracts_cache)} contracts")
                else:
                    logger.error(f"Failed to fetch contracts: {result}")
                    return web.json_response({
                        'success': False,
                        'error': 'Failed to fetch contracts'
                    }, status=500)
            
            # Filter contracts based on search query
            filtered_contracts = []
            for contract in self.contracts_cache:
                symbol = contract.get('symbol', '')
                # Search in symbol (e.g., BTC_USDT, SOL_USDT)
                if search_query in symbol:
                    filtered_contracts.append({
                        'symbol': symbol,
                        'displayName': contract.get('displayName', symbol),
                        'baseCoin': contract.get('baseCoin', ''),
                        'quoteCoin': contract.get('quoteCoin', 'USDT'),
                        'contractSize': float(contract.get('contractSize', 1)),
                        'minVol': float(contract.get('minVol', 1)),
                        'volUnit': float(contract.get('volUnit', 1)),
                        'priceUnit': float(contract.get('priceUnit', 0.01)),
                        'state': contract.get('state', 0),  # 0: enabled, 1: delivery, 2: maintenance, 3: canceled
                        'isReverse': contract.get('isReverse', False),
                        'maxLeverage': int(contract.get('maxLeverage', 125))
                    })
            
            # Sort by relevance (exact matches first)
            filtered_contracts.sort(key=lambda x: (
                x['symbol'] != f"{search_query}_USDT",  # Exact match with USDT
                x['symbol'] != search_query,  # Exact symbol match
                x['baseCoin'] != search_query  # Base coin match
            ))
            
            return web.json_response({
                'success': True,
                'instruments': filtered_contracts[:20]  # Return top 20 matches
            })
            
        except Exception as e:
            logger.error(f"Failed to search instruments: {e}")
            return web.json_response({
                'success': False,
                'error': str(e)
            }, status=500)
    
    async def create_market_order(self, request):
        """Create a market order on MEXC futures"""
        try:
            data = await request.json()
            
            # Validate required fields
            required_fields = ['symbol', 'size', 'side']
            for field in required_fields:
                if field not in data:
                    return web.json_response({
                        'success': False,
                        'error': f'Missing required field: {field}'
                    }, status=400)
            
            symbol = data['symbol']
            size = float(data['size'])
            side = data['side'].upper()  # 'BUY' or 'SELL' for long/short
            
            # Validate side
            if side not in ['BUY', 'SELL']:
                return web.json_response({
                    'success': False,
                    'error': 'Side must be either BUY or SELL'
                }, status=400)
            
            # Convert BUY/SELL to position side for MEXC
            # For market orders: BUY = LONG (1), SELL = SHORT (2)
            open_type = 1 if side == 'BUY' else 2
            
            logger.info(f" Creating MEXC market order: {side} {size} {symbol}")
            
            # Prepare order parameters according to MEXC API
            order_params = {
                'symbol': symbol,
                'vol': size,
                'leverage': 10,  # Default leverage
                'side': open_type,  # 1 for LONG, 2 for SHORT
                'type': 5,  # 5 for market order
                'openType': 1,  # 1 for isolated margin
                'positionId': 0  # 0 for new position
            }
            
            logger.info(f"Order params: {order_params}")
            
            # Send order request
            result = await self._make_request('POST', '/api/v1/private/order/submit', json_data=order_params)
            
            logger.info(f"Order response: {result}")
            
            if result.get('success'):
                order_data = result.get('data', {})
                
                return web.json_response({
                    'success': True,
                    'order': {
                        'orderId': order_data.get('orderId', f"mexc_{int(time.time() * 1000)}"),
                        'symbol': symbol,
                        'side': side,
                        'positionSide': 'LONG' if side == 'BUY' else 'SHORT',
                        'size': size,
                        'type': 'MARKET',
                        'status': 'submitted',
                        'timestamp': datetime.now().isoformat(),
                        'leverage': 10,
                        'isSimulated': False
                    }
                })
            else:
                error_msg = result.get('message', 'Unknown error')
                code = result.get('code', 'UNKNOWN')
                logger.error(f" MEXC order failed: {error_msg} (code: {code})")
                
                # Common error handling
                if 'auth' in error_msg.lower() or 'token' in error_msg.lower():
                    error_msg = "Authentication failed. Token may be expired or invalid."
                elif 'balance' in error_msg.lower():
                    error_msg = "Insufficient balance to place order."
                
                return web.json_response({
                    'success': False,
                    'error': f'MEXC order failed: {error_msg}',
                    'code': code
                }, status=400)
                
        except Exception as e:
            logger.error(f"Failed to create market order: {e}")
            return web.json_response({
                'success': False,
                'error': str(e)
            }, status=500)
    
    async def get_positions(self, request):
        """Get all open positions"""
        try:
            result = await self._make_request('GET', '/api/v1/private/position/open_positions')
            
            if result.get('success'):
                positions = []
                for pos in result.get('data', []):
                    positions.append({
                        'symbol': pos.get('symbol'),
                        'positionId': pos.get('positionId'),
                        'side': 'LONG' if pos.get('holdSide') == 1 else 'SHORT',
                        'size': float(pos.get('holdVol', 0)),
                        'avgPrice': float(pos.get('avgPrice', 0)),
                        'markPrice': float(pos.get('markPrice', 0)),
                        'unrealizedPnl': float(pos.get('unrealisedPnl', 0)),
                        'leverage': int(pos.get('leverage', 1))
                    })
                
                return web.json_response({
                    'success': True,
                    'positions': positions
                })
            else:
                return web.json_response({
                    'success': False,
                    'error': result.get('message', 'Failed to fetch positions')
                }, status=400)
                
        except Exception as e:
            logger.error(f"Failed to get positions: {e}")
            return web.json_response({
                'success': False,
                'error': str(e)
            }, status=500)
    
    async def close_position(self, request):
        """Close a position"""
        try:
            data = await request.json()
            position_id = data.get('positionId')
            
            if not position_id:
                return web.json_response({
                    'success': False,
                    'error': 'Position ID required'
                }, status=400)
            
            # Get position details first
            positions_result = await self._make_request('GET', '/api/v1/private/position/open_positions')
            
            position = None
            if positions_result.get('success'):
                for pos in positions_result.get('data', []):
                    if str(pos.get('positionId')) == str(position_id):
                        position = pos
                        break
            
            if not position:
                return web.json_response({
                    'success': False,
                    'error': 'Position not found'
                }, status=404)
            
            # Close position with market order in opposite direction
            close_params = {
                'symbol': position.get('symbol'),
                'vol': float(position.get('holdVol')),
                'leverage': position.get('leverage'),
                'side': 2 if position.get('holdSide') == 1 else 1,  # Opposite side
                'type': 5,  # Market order
                'openType': 1,
                'positionId': position_id
            }
            
            result = await self._make_request('POST', '/api/v1/private/order/submit', json_data=close_params)
            
            if result.get('success'):
                return web.json_response({
                    'success': True,
                    'result': {
                        'positionId': position_id,
                        'status': 'closing',
                        'orderId': result.get('data', {}).get('orderId'),
                        'pnl': float(position.get('unrealisedPnl', 0))
                    }
                })
            else:
                return web.json_response({
                    'success': False,
                    'error': result.get('message', 'Failed to close position')
                }, status=400)
                
        except Exception as e:
            logger.error(f"Failed to close position: {e}")
            return web.json_response({
                'success': False,
                'error': str(e)
            }, status=500)
    
    async def get_account_info(self, request):
        """Get account information"""
        try:
            result = await self._make_request('GET', '/api/v1/private/account/assets')
            
            if result.get('success'):
                account_data = result.get('data', {})
                return web.json_response({
                    'success': True,
                    'account': {
                        'balance': float(account_data.get('balance', 0)),
                        'availableBalance': float(account_data.get('availableBalance', 0)),
                        'frozenBalance': float(account_data.get('frozenBalance', 0)),
                        'unrealizedPnl': float(account_data.get('unrealisedPnl', 0)),
                        'currency': account_data.get('currency', 'USDT')
                    }
                })
            else:
                return web.json_response({
                    'success': False,
                    'error': result.get('message', 'Failed to fetch account info')
                }, status=400)
                
        except Exception as e:
            logger.error(f"Failed to get account info: {e}")
            return web.json_response({
                'success': False,
                'error': str(e)
            }, status=500)
    
    async def health(self, request):
        """Health check endpoint"""
        return web.json_response({
            'status': 'healthy',
            'service': 'mexc-futures-service',
            'timestamp': datetime.now().isoformat(),
            'bypass_enabled': True,
            'auth_method': 'token'
        })
    
    async def cleanup(self):
        """Cleanup resources"""
        if self.session:
            await self.session.close()

async def create_app():
    """Create and configure the aiohttp application"""
    app = web.Application()
    service = MEXCService()
    
    # Store service in app
    app['service'] = service
    
    # Add routes
    app.router.add_get('/health', service.health)
    app.router.add_get('/time', service.get_server_time)
    app.router.add_post('/search', service.search_instruments)
    app.router.add_post('/order', service.create_market_order)
    app.router.add_get('/positions', service.get_positions)
    app.router.add_post('/close-position', service.close_position)
    app.router.add_get('/account', service.get_account_info)
    
    # Cleanup on shutdown
    async def cleanup_handler(app):
        await service.cleanup()
    
    app.on_cleanup.append(cleanup_handler)
    
    return app

async def main():
    """Main entry point"""
    port = int(os.getenv('MEXC_SERVICE_PORT', '3004'))
    
    app = await create_app()
    
    logger.info(f"Starting MEXC Futures service on port {port}")
    
    runner = web.AppRunner(app)
    await runner.setup()
    
    site = web.TCPSite(runner, '127.0.0.1', port)
    await site.start()
    
    logger.info(f"Service successfully started on http://127.0.0.1:{port}")
    logger.info(f"Using token-based authentication")
    
    try:
        await asyncio.Event().wait()
    except KeyboardInterrupt:
        pass
    finally:
        await runner.cleanup()

if __name__ == '__main__':
    asyncio.run(main())