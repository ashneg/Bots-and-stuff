"""
Lighter client management and initialization
"""

import lighter
from typing import Optional, Tuple
from .config import LighterConfig
from .logger import LighterLogger


class LighterClientManager:
    """Manages Lighter API and Signer clients"""
    
    def __init__(self, config: LighterConfig, logger: LighterLogger):
        self.config = config
        self.logger = logger.get_logger()
        self.api_client: Optional[lighter.ApiClient] = None
        self.signer_client: Optional[lighter.SignerClient] = None
        self.order_api: Optional[lighter.OrderApi] = None
        self.account_api: Optional[lighter.AccountApi] = None
    
    async def initialize(self) -> Tuple[bool, list[str]]:
        """Initialize both API and Signer clients"""
        errors = []
        
        # Initialize API client
        api_success, api_error = await self._init_api_client()
        if not api_success:
            errors.append(api_error)
        
        # Initialize Signer client (only if API client works)
        if api_success:
            signer_success, signer_error = await self._init_signer_client()
            if not signer_success:
                errors.append(signer_error)
        
        success = len(errors) == 0
        return success, errors
    
    async def _init_api_client(self) -> Tuple[bool, Optional[str]]:
        """Initialize the API client for public endpoints"""
        try:
            self.logger.info("Initializing API client...")
            
            self.api_client = lighter.ApiClient(
                configuration=lighter.Configuration(host=self.config.base_url)
            )
            
            # Create reusable API instances
            self.order_api = lighter.OrderApi(self.api_client)
            self.account_api = lighter.AccountApi(self.api_client)
            
            # Test the API client
            order_books = await self.order_api.order_books()
            
            self.logger.info(f" API client initialized successfully - {len(order_books.order_books)} markets available")
            return True, None
            
        except Exception as e:
            error_msg = f"Failed to initialize API client: {e}"
            self.logger.error(f" {error_msg}")
            self.api_client = None
            return False, error_msg
    
    async def _init_signer_client(self) -> Tuple[bool, Optional[str]]:
        """Initialize the Signer client for authenticated operations"""
        if not self.config.api_key or not self.config.private_key:
            error_msg = "Missing credentials for authenticated operations"
            self.logger.warning(f"  {error_msg}")
            return False, error_msg
        
        # Only try the configured API key index - no need to iterate
        try:
            self.logger.info(f" Attempting signer client with API key index: {self.config.api_key_index}")
            
            self.signer_client = lighter.SignerClient(
                url=self.config.base_url,
                private_key=self.config.private_key,
                account_index=self.config.account_index,
                api_key_index=self.config.api_key_index
            )
            
            self.logger.info(f" Signer client initialized successfully with API key index: {self.config.api_key_index}")
            return True, None
            
        except Exception as e:
            error_msg = f"Failed to initialize signer client with API key index {self.config.api_key_index}: {e}"
            self.logger.warning(f" {error_msg}")
            self.signer_client = None
            return False, error_msg
    
    def is_authenticated(self) -> bool:
        """Check if signer client is available for authenticated operations"""
        return self.signer_client is not None
    
    def is_api_available(self) -> bool:
        """Check if API client is available for public operations"""
        return self.api_client is not None
    
    def get_order_api(self) -> Optional[lighter.OrderApi]:
        """Get the reusable OrderApi instance"""
        return self.order_api
    
    def get_account_api(self) -> Optional[lighter.AccountApi]:
        """Get the reusable AccountApi instance"""
        return self.account_api
    
    def get_status(self) -> dict:
        """Get client status information"""
        return {
            'api_client_available': self.is_api_available(),
            'signer_client_available': self.is_authenticated(),
            'account_index': self.config.account_index,
            'api_key_index': self.config.api_key_index,
            'base_url': self.config.base_url
        }