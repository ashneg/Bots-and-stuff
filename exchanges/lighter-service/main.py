#!/usr/bin/env python3
"""
Lighter Exchange Service - Main Entry Point
"""

import asyncio
import sys
import os
import logging

# Configure logging VERY early to prevent third-party interference
logging.basicConfig(level=logging.CRITICAL, handlers=[])
root_logger = logging.getLogger()
root_logger.handlers.clear()
root_logger.setLevel(logging.CRITICAL)

# Add src directory to Python path
sys.path.insert(0, os.path.join(os.path.dirname(__file__), 'src'))

from src.service import main

if __name__ == '__main__':
    asyncio.run(main())