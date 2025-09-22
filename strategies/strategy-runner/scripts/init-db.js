#!/usr/bin/env node

import { getTradeDatabase } from '../src/services/TradeDatabaseService.js';

/**
 * Initialize database schema
 */
async function initializeDatabase() {
    console.log('🔧 Initializing database schema...');
    
    const db = getTradeDatabase();
    
    try {
        await db.initializeSchema();
        console.log('✅ Database schema initialized successfully');
        
        // Test the connection
        const testStrategy = await db.registerStrategy({
            workerId: 'test-' + Date.now(),
            strategyType: 'delta-neutral',
            pair: 'TEST/USDC',
            initialCapital: 1000,
            status: 'test'
        });
        
        console.log('✅ Test strategy created:', testStrategy);
        
        // Clean up test
        await db.pool.query('DELETE FROM strategies WHERE worker_id LIKE $1', ['test-%']);
        console.log('✅ Test cleanup completed');
        
    } catch (error) {
        console.error('❌ Database initialization failed:', error);
        process.exit(1);
    } finally {
        await db.close();
    }
}

// Run if called directly
if (process.argv[1] === new URL(import.meta.url).pathname) {
    initializeDatabase();
}