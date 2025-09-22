"""
Configuration management for Lighter service
"""

import os
from typing import Optional
from dotenv import load_dotenv

# Load environment variables from fidiVaults root directory
load_dotenv(os.path.join(os.path.dirname(__file__), '../../../.env'))


class LighterConfig:
    """Configuration class for Lighter service"""
    
    def __init__(self):
        self.base_url = os.getenv('LIGHTER_API_URL', 'https://mainnet.zklighter.elliot.ai')
        self.api_key = os.getenv('LIGHTER_API_KEY')
        self.private_key = self._clean_private_key(os.getenv('LIGHTER_PRIVATE_KEY'))
        self.account_index = int(os.getenv('LIGHTER_ACCOUNT_INDEX', '0'))
        self.api_key_index = int(os.getenv('LIGHTER_API_KEY_INDEX', '0'))
        self.port = int(os.getenv('LIGHTER_SERVICE_PORT', os.getenv('LIGHTER_PORT', '3002')))
        
        # Logging configuration
        self.log_level = os.getenv('LOG_LEVEL', 'INFO').upper()
        self.log_to_file = os.getenv('LOG_TO_FILE', 'true').lower() == 'true'
        
    def _clean_private_key(self, private_key: Optional[str]) -> Optional[str]:
        """Clean up private key format if it has brackets"""
        if private_key and private_key.startswith('[') and private_key.endswith(']'):
            return private_key[1:-1]
        return private_key
    
    def validate(self) -> tuple[bool, list[str]]:
        """Validate configuration and return errors if any"""
        errors = []
        
        if not self.api_key:
            errors.append("LIGHTER_API_KEY is required")
            
        if not self.private_key:
            errors.append("LIGHTER_PRIVATE_KEY is required")
            
        if self.account_index < 0:
            errors.append("LIGHTER_ACCOUNT_INDEX must be non-negative")
            
        if self.api_key_index < 0:
            errors.append("LIGHTER_API_KEY_INDEX must be non-negative")
            
        return len(errors) == 0, errors
    
    def to_dict(self) -> dict:
        """Convert config to dictionary for logging (excluding sensitive data)"""
        return {
            'base_url': self.base_url,
            'api_key_set': bool(self.api_key),
            'private_key_set': bool(self.private_key),
            'account_index': self.account_index,
            'api_key_index': self.api_key_index,
            'port': self.port,
            'log_level': self.log_level,
            'log_to_file': self.log_to_file
        }