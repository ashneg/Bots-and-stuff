import dotenv from 'dotenv';
import { createLogger } from './logger.js';

dotenv.config();

const logger = createLogger('config-manager');

/**
 * Centralized configuration manager for environment variables
 */
export class ConfigManager {
    constructor() {
        this.config = this.loadConfiguration();
        this.validateConfiguration();
    }

    loadConfiguration() {
        return {
            // Server Configuration
            server: {
                port: parseInt(process.env.PORT || '3001'),
                nodeEnv: process.env.NODE_ENV || 'development'
            },

            // Solana Configuration
            solana: {
                rpcUrl: process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com',
                commitment: process.env.SOLANA_COMMITMENT || 'confirmed',
                minSolReserve: parseFloat(process.env.MIN_SOL_RESERVE || '0.2')
            },

            // Meteora Configuration
            meteora: {
                apiUrl: process.env.METEORA_API_URL || 'https://dlmm-api.meteora.ag',
                privateKey: process.env.METEORA_PRIVATE_KEY
            },

            // Lighter Configuration
            lighter: {
                apiUrl: process.env.LIGHTER_API_URL || 'https://mainnet.zklighter.elliot.ai',
                wsUrl: process.env.LIGHTER_WS_URL || 'wss://mainnet.zklighter.elliot.ai/stream',
                serviceUrl: process.env.LIGHTER_SERVICE_URL || 'http://localhost:3002',
                servicePort: parseInt(process.env.LIGHTER_SERVICE_PORT || '3002'),
                apiKey: process.env.LIGHTER_API_KEY,
                privateKey: process.env.LIGHTER_PRIVATE_KEY,
                accountIndex: parseInt(process.env.LIGHTER_ACCOUNT_INDEX || '0'),
                apiKeyIndex: parseInt(process.env.LIGHTER_API_KEY_INDEX || '0')
            },

            // Database Configuration
            database: {
                url: process.env.DATABASE_URL
            },

            // Strategy Defaults
            strategy: {
                defaultPair: process.env.DEFAULT_PAIR || 'SOL/USDC',
                defaultRangePercent: parseFloat(process.env.DEFAULT_RANGE_PERCENT || '5'),
                rebalanceCheckInterval: parseInt(process.env.REBALANCE_CHECK_INTERVAL || '30000'),
                outOfRangeThreshold: parseInt(process.env.OUT_OF_RANGE_THRESHOLD || '30000')
            },

            // Monitoring
            monitoring: {
                metricsPort: parseInt(process.env.METRICS_PORT || '9090'),
                enableMetrics: process.env.ENABLE_METRICS === 'true'
            }
        };
    }

    validateConfiguration() {
        const required = [];

        // Add required fields based on environment
        if (this.config.server.nodeEnv === 'production') {
            required.push(
                { path: 'meteora.privateKey', value: this.config.meteora.privateKey },
                { path: 'lighter.apiKey', value: this.config.lighter.apiKey },
                { path: 'lighter.privateKey', value: this.config.lighter.privateKey }
            );
        }

        const missing = required.filter(item => !item.value).map(item => item.path);
        
        if (missing.length > 0) {
            logger.error('Missing required configuration', { missing });
            throw new Error(`Missing required configuration: ${missing.join(', ')}`);
        }
    }

    get(path) {
        return path.split('.').reduce((obj, key) => obj?.[key], this.config);
    }

    getAll() {
        return this.config;
    }

    // Convenience getters
    get server() { return this.config.server; }
    get solana() { return this.config.solana; }
    get meteora() { return this.config.meteora; }
    get lighter() { return this.config.lighter; }
    get database() { return this.config.database; }
    get strategy() { return this.config.strategy; }
    get monitoring() { return this.config.monitoring; }
}

// Singleton instance
let configInstance;

export function getConfig() {
    if (!configInstance) {
        configInstance = new ConfigManager();
    }
    return configInstance;
}

// Export convenience function for getting specific config values
export function config(path) {
    return getConfig().get(path);
}