#!/usr/bin/env node

import dotenv from 'dotenv';
import { StrategyRunnerService } from './StrategyRunnerService.js';
import { createLogger } from './utils/logger.js';
import { getTradeDatabase } from './services/TradeDatabaseService.js';

// Load environment variables
dotenv.config();

const logger = createLogger('main');

/**
 * Main entry point for Strategy Runner Service
 */
async function main() {
    logger.info('Starting Fidi Finance Strategy Runner');
    
    const service = new StrategyRunnerService({
        port: process.env.STRATEGY_RUNNER_PORT || 3000,
        maxWorkers: parseInt(process.env.MAX_WORKERS) || 10
    });

    // Graceful shutdown handlers
    const gracefulShutdown = async (signal) => {
        logger.info(`Received ${signal}, shutting down gracefully`);
        
        try {
            await service.stop();
            logger.info('Graceful shutdown completed');
            process.exit(0);
        } catch (error) {
            logger.error('Error during shutdown', error);
            process.exit(1);
        }
    };

    process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
    process.on('SIGINT', () => gracefulShutdown('SIGINT'));

    // Handle uncaught exceptions
    process.on('uncaughtException', (error) => {
        logger.error('Uncaught exception', error);
        process.exit(1);
    });

    process.on('unhandledRejection', (reason, promise) => {
        logger.error('Unhandled rejection', { reason, promise });
        process.exit(1);
    });

    try {
        // Initialize database
        const db = getTradeDatabase();
        try {
            await db.initializeSchema();
            logger.info('Database schema initialized');
        } catch (dbError) {
            logger.warn('Database initialization warning:', dbError.message);
            // Continue running - database is optional
        }
        
        await service.start();
        
        logger.info('Strategy Runner Service is ready');
        logger.info('Available endpoints:');
        logger.info('   GET  /health           - Health check');
        logger.info('   GET  /strategies       - List all strategies');
        logger.info('   POST /strategies       - Create new strategy');
        logger.info('   GET  /strategies/:id   - Get strategy status');
        logger.info('   PUT  /strategies/:id/config - Update strategy config');
        logger.info('   POST /strategies/:id/pause  - Pause strategy');
        logger.info('   POST /strategies/:id/resume - Resume strategy');
        logger.info('   DELETE /strategies/:id - Stop strategy');
        logger.info('   POST /strategies/stop-all - Stop all strategies');
        logger.info('   GET  /stats           - Get aggregated statistics');
        
    } catch (error) {
        logger.error('Failed to start Strategy Runner Service', error);
        process.exit(1);
    }
}

// Start the application
main().catch((error) => {
    logger.error('Fatal error', error);
    process.exit(1);
});