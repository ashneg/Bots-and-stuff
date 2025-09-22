"""
WebSocket Manager for Lighter Exchange

This module manages WebSocket connections to Lighter exchange for real-time
order book data. Since the REST API doesn't provide bids/asks, we need to
use WebSocket for price discovery.
"""

import asyncio
import json
import logging
from typing import Dict, List, Optional, Callable, Any
from datetime import datetime, timedelta
import websockets
from collections import defaultdict

from src.logger import LighterLogger


class WebSocketManager:
    """Manages WebSocket connections for real-time order book data"""
    
    def __init__(self, base_url: str, logger_manager: LighterLogger):
        self.logger = logger_manager.get_logger()
        # Convert API URL to WebSocket URL
        ws_host = base_url.replace("https://", "").replace("/api/v1", "")
        self.ws_url = f"wss://{ws_host}/stream"
        
        # Order book cache: market_id -> {bids: [], asks: [], timestamp: datetime}
        self.order_books: Dict[int, Dict] = {}
        
        # Market symbol mapping: symbol -> market_id
        self.symbol_to_market_id: Dict[str, int] = {}
        
        # WebSocket connection
        self.ws_connection = None
        self.ws_task = None
        
        # Subscribed markets
        self.subscribed_markets: set = set()
        
        # Connection state
        self.is_connected = False
        self.last_update = datetime.utcnow()
        
        # Cache expiry (5 seconds)
        self.cache_expiry = timedelta(seconds=5)
        
    async def start(self):
        """Start the WebSocket connection"""
        if self.ws_task and not self.ws_task.done():
            self.logger.info("WebSocket already running")
            return
            
        self.ws_task = asyncio.create_task(self._run_websocket())
        
        # Wait for initial connection
        for _ in range(10):  # 5 seconds timeout
            if self.is_connected:
                self.logger.info(" WebSocket manager started successfully")
                return
            await asyncio.sleep(0.5)
            
        self.logger.warning(" WebSocket connection timeout")
    
    async def stop(self):
        """Stop the WebSocket connection"""
        if self.ws_connection:
            await self.ws_connection.close()
            self.ws_connection = None
            
        if self.ws_task:
            self.ws_task.cancel()
            try:
                await self.ws_task
            except asyncio.CancelledError:
                pass
            
        self.is_connected = False
        self.logger.info("WebSocket manager stopped")
    
    async def subscribe_market(self, market_id: int):
        """Subscribe to order book updates for a market"""
        if market_id in self.subscribed_markets:
            return
            
        self.subscribed_markets.add(market_id)
        
        if self.ws_connection and not self.ws_connection.closed:
            subscribe_msg = {
                "type": "subscribe",
                "channel": f"order_book:{market_id}"
            }
            await self.ws_connection.send(json.dumps(subscribe_msg))
            self.logger.info(f" Subscribed to order book for market {market_id}")
    
    def set_symbol_mapping(self, symbol: str, market_id: int):
        """Set symbol to market ID mapping"""
        self.symbol_to_market_id[symbol.upper()] = market_id
        self.logger.debug(f"Mapped {symbol} -> market {market_id}")
    
    def get_order_book(self, symbol: str) -> Optional[Dict]:
        """
        Get cached order book for a symbol
        
        Returns:
            Dict with bids, asks, timestamp or None if not available/expired
        """
        market_id = self.symbol_to_market_id.get(symbol.upper())
        if market_id is None:
            self.logger.warning(f"No market ID mapping for symbol {symbol}")
            return None
            
        order_book = self.order_books.get(market_id)
        if not order_book:
            self.logger.warning(f"No order book data for market {market_id}")
            return None
            
        # Check if data is fresh
        if datetime.utcnow() - order_book['timestamp'] > self.cache_expiry:
            self.logger.warning(f"Order book data for {symbol} is stale")
            return None
            
        return order_book
    
    def get_mid_price(self, symbol: str) -> Optional[float]:
        """Get mid price for a symbol from cached order book"""
        order_book = self.get_order_book(symbol)
        if not order_book:
            return None
            
        bids = order_book.get('bids', [])
        asks = order_book.get('asks', [])
        
        if not bids or not asks:
            return None
            
        best_bid = float(bids[0]['price'])
        best_ask = float(asks[0]['price'])
        return (best_bid + best_ask) / 2
    
    async def _run_websocket(self):
        """Run WebSocket connection with automatic reconnection"""
        while True:
            try:
                self.logger.info(f" Connecting to WebSocket: {self.ws_url}")
                
                async with websockets.connect(
                    self.ws_url,
                    ping_interval=20,
                    ping_timeout=10,
                    close_timeout=10
                ) as websocket:
                    self.ws_connection = websocket
                    self.is_connected = True
                    
                    # Wait for connection message
                    connected_msg = await websocket.recv()
                    self.logger.info(f" WebSocket connected: {connected_msg}")
                    
                    # Resubscribe to all markets
                    for market_id in self.subscribed_markets:
                        subscribe_msg = {
                            "type": "subscribe",
                            "channel": f"order_book:{market_id}"
                        }
                        await websocket.send(json.dumps(subscribe_msg))
                        self.logger.info(f" Resubscribed to market {market_id}")
                    
                    # Start ping task
                    ping_task = asyncio.create_task(self._send_pings())
                    
                    try:
                        # Process messages
                        async for message in websocket:
                            await self._handle_message(json.loads(message))
                    finally:
                        ping_task.cancel()
                        
            except Exception as e:
                self.logger.error(f" WebSocket error: {e}")
                self.is_connected = False
                
            # Wait before reconnecting
            await asyncio.sleep(5)
    
    async def _send_pings(self):
        """Send periodic pings to keep connection alive"""
        while True:
            try:
                if self.ws_connection and not self.ws_connection.closed:
                    ping_msg = {"type": "ping"}
                    await self.ws_connection.send(json.dumps(ping_msg))
                    self.logger.debug(" Sent ping")
                await asyncio.sleep(30)
            except Exception as e:
                self.logger.error(f" Error sending ping: {e}")
                break
    
    async def _handle_message(self, message: Dict):
        """Handle incoming WebSocket messages"""
        try:
            msg_type = message.get('type')
            
            if msg_type == 'subscribed':
                self.logger.info(f" Subscribed to channel: {message.get('channel')}")
                
            elif msg_type == 'pong':
                self.logger.debug(" Received pong")
                
            elif msg_type == 'update':
                # Handle order book update
                channel = message.get('channel', '')
                if channel.startswith('order_book:'):
                    market_id = int(channel.split(':')[1])
                    order_book = message.get('order_book', {})
                    
                    if order_book:
                        self.order_books[market_id] = {
                            'bids': order_book.get('bids', []),
                            'asks': order_book.get('asks', []),
                            'timestamp': datetime.utcnow()
                        }
                        self.last_update = datetime.utcnow()
                        
                        # Log first update for debugging
                        if market_id not in self.order_books or len(self.order_books) <= 3:
                            bids = order_book.get('bids', [])
                            asks = order_book.get('asks', [])
                            if bids and asks:
                                self.logger.info(f" Order book update for market {market_id}: "
                                               f"bid={bids[0]['price']}, ask={asks[0]['price']}")
                
            elif msg_type == 'error':
                self.logger.error(f" WebSocket error: {message}")
                
        except Exception as e:
            self.logger.error(f" Error handling message: {e}")