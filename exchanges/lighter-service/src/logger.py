"""
Logging configuration for Lighter service
"""

import logging
import os
from datetime import datetime
from typing import Optional


class LighterLogger:
    """Centralized logging configuration"""
    
    def __init__(self, log_level: str = 'INFO', log_to_file: bool = True, service_name: str = 'lighter-service'):
        self.service_name = service_name
        self.log_level = getattr(logging, log_level.upper(), logging.INFO)
        self.log_to_file = log_to_file
        self.logger = self._setup_logger()
    
    def _setup_logger(self) -> logging.Logger:
        """Setup and configure logger"""
        logger = logging.getLogger(self.service_name)
        logger.setLevel(self.log_level)
        
        # Prevent propagation to root logger to avoid duplicates
        logger.propagate = False
        
        # Clear existing handlers to avoid duplicates
        logger.handlers.clear()
        
        # Completely suppress root logger and configure it early to prevent SDK interference
        root_logger = logging.getLogger()
        root_logger.handlers.clear()
        root_logger.setLevel(logging.CRITICAL)
        root_logger.propagate = False
        
        # Configure basic logging to prevent automatic setup
        logging.basicConfig(level=logging.CRITICAL, handlers=[])
        
        # Create formatter
        formatter = logging.Formatter(
            '[%(asctime)s] %(levelname)s:%(name)s: %(message)s',
            datefmt='%Y-%m-%d %H:%M:%S'
        )
        
        # Console handler
        console_handler = logging.StreamHandler()
        console_handler.setLevel(self.log_level)
        console_handler.setFormatter(formatter)
        logger.addHandler(console_handler)
        
        # File handler (optional)
        if self.log_to_file:
            log_file = f'{self.service_name}.log'
            file_handler = logging.FileHandler(log_file)
            file_handler.setLevel(self.log_level)
            file_handler.setFormatter(formatter)
            logger.addHandler(file_handler)
        
        return logger
    
    def get_logger(self) -> logging.Logger:
        """Get the configured logger instance"""
        return self.logger
    
    def log_startup_info(self, config: dict):
        """Log service startup information"""
        self.logger.info("=" * 60)
        self.logger.info(f"{self.service_name.upper()} INITIALIZATION")
        self.logger.info("=" * 60)
        
        for key, value in config.items():
            if 'key' in key.lower() and value and isinstance(value, str):
                # Mask sensitive information
                masked_value = f" SET ({value[:10]}...)" if len(value) > 10 else " SET"
                self.logger.info(f"{key.replace('_', ' ').title()}: {masked_value}")
            else:
                status = " SET" if value else " NOT SET"
                self.logger.info(f"{key.replace('_', ' ').title()}: {value} {status if isinstance(value, bool) else ''}")
        
        self.logger.info("=" * 60)
    
    def log_error_with_context(self, operation: str, error: Exception, context: Optional[dict] = None):
        """Log error with additional context"""
        self.logger.error(f" {operation} failed: {error}")
        self.logger.error(f"   Error type: {type(error).__name__}")
        
        if context:
            self.logger.error("   Context:")
            for key, value in context.items():
                self.logger.error(f"     {key}: {value}")
    
    def log_success(self, operation: str, details: Optional[dict] = None):
        """Log successful operation"""
        self.logger.info(f" {operation} successful")
        
        if details:
            for key, value in details.items():
                self.logger.info(f"   {key}: {value}")
    
    def log_warning_with_context(self, message: str, context: Optional[dict] = None):
        """Log warning with context"""
        self.logger.warning(f"  {message}")
        
        if context:
            for key, value in context.items():
                self.logger.warning(f"   {key}: {value}")