import pg from 'pg';
import { createLogger } from '../utils/logger.js';
import { getConfig } from '../utils/ConfigManager.js';

const { Pool } = pg;
const logger = createLogger('trade-database');

/**
 * Database service for tracking trades, positions, and performance
 * Uses PostgreSQL with connection pooling for async operations
 */
export class TradeDatabaseService {
    constructor() {
        const config = getConfig();
        
        // Initialize connection pool
        this.pool = new Pool({
            connectionString: config.database.url || process.env.DATABASE_URL,
            max: 20, // Maximum number of clients in the pool
            idleTimeoutMillis: 30000,
            connectionTimeoutMillis: 2000,
            // SSL configuration for production
            ssl: config.server.nodeEnv === 'production' ? {
                rejectUnauthorized: false
            } : false
        });

        // Handle pool errors
        this.pool.on('error', (err) => {
            logger.error('Unexpected database pool error', err);
        });

        // Test connection on startup
        this.testConnection();
    }

    /**
     * Test database connection
     */
    async testConnection() {
        try {
            const client = await this.pool.connect();
            await client.query('SELECT NOW()');
            client.release();
            logger.info(' Database connection established');
        } catch (error) {
            logger.error('Error: Database connection failed:', error);
        }
    }

    /**
     * Initialize database schema
     */
    async initializeSchema() {
        const client = await this.pool.connect();
        try {
            // Read and execute migration script
            const fs = await import('fs/promises');
            const path = await import('path');
            const { fileURLToPath } = await import('url');
            
            const __dirname = path.dirname(fileURLToPath(import.meta.url));
            const migrationPath = path.join(__dirname, '../../migrations/001_create_trades_schema.sql');
            const schema = await fs.readFile(migrationPath, 'utf8');
            
            await client.query(schema);
            logger.info(' Database schema initialized');
        } catch (error) {
            logger.error('Failed to initialize schema:', error);
            throw error;
        } finally {
            client.release();
        }
    }

    /**
     * Register a new strategy
     * @param {object} strategyData - Strategy configuration
     * @returns {Promise<string>} Strategy ID
     */
    async registerStrategy(strategyData) {
        const query = `
            INSERT INTO strategies (
                worker_id, strategy_type, pair, pool_address, 
                lighter_instrument, initial_capital, status, config
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
            ON CONFLICT (worker_id) 
            DO UPDATE SET 
                status = $7,
                updated_at = CURRENT_TIMESTAMP
            RETURNING id
        `;

        try {
            const result = await this.pool.query(query, [
                strategyData.workerId,
                strategyData.strategyType || 'delta-neutral',
                strategyData.pair,
                strategyData.poolAddress,
                strategyData.lighterInstrument,
                strategyData.initialCapital || 0,
                strategyData.status || 'active',
                JSON.stringify(strategyData.config || {})
            ]);

            return result.rows[0].id;
        } catch (error) {
            logger.error('Failed to register strategy:', error);
            throw error;
        }
    }

    /**
     * Record a trade asynchronously
     * @param {object} tradeData - Trade information
     */
    async recordTrade(tradeData) {
        const query = `
            INSERT INTO trades (
                strategy_id, trade_type, exchange, pair, side, 
                price, amount, value_usd, fees, slippage, 
                transaction_hash, position_id, status, error_message, metadata
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
            RETURNING id
        `;

        // Execute async without waiting
        this.pool.query(query, [
            tradeData.strategyId,
            tradeData.tradeType,
            tradeData.exchange,
            tradeData.pair,
            tradeData.side,
            tradeData.price,
            tradeData.amount,
            tradeData.valueUsd,
            tradeData.fees || 0,
            tradeData.slippage || 0,
            tradeData.transactionHash,
            tradeData.positionId,
            tradeData.status || 'completed',
            tradeData.errorMessage,
            JSON.stringify(tradeData.metadata || {})
        ]).then(result => {
            logger.info(` Trade recorded: ${result.rows[0].id}`, {
                type: tradeData.tradeType,
                exchange: tradeData.exchange,
                amount: tradeData.amount
            });
        }).catch(error => {
            logger.error('Failed to record trade:', error);
        });
    }

    /**
     * Record position opening
     * @param {object} positionData - Position information
     */
    async recordPositionOpen(positionData) {
        const query = `
            INSERT INTO positions (
                strategy_id, position_id, exchange, pair, position_type,
                entry_price, amount, value_usd, metadata
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
            ON CONFLICT (position_id) 
            DO UPDATE SET 
                current_price = $6,
                value_usd = $8,
                metadata = $9
            RETURNING id
        `;

        // Execute async
        this.pool.query(query, [
            positionData.strategyId,
            positionData.positionId,
            positionData.exchange,
            positionData.pair,
            positionData.positionType,
            positionData.entryPrice,
            positionData.amount,
            positionData.valueUsd,
            JSON.stringify(positionData.metadata || {})
        ]).then(result => {
            logger.info(` Position opened: ${positionData.positionId}`);
        }).catch(error => {
            logger.error('Failed to record position:', error);
        });
    }

    /**
     * Update position status and record closing
     * @param {string} positionId - Position ID
     * @param {object} closeData - Closing information
     */
    async recordPositionClose(positionId, closeData) {
        const query = `
            UPDATE positions 
            SET status = 'closed',
                closed_at = CURRENT_TIMESTAMP,
                current_price = $2,
                unrealized_pnl = $3,
                fees_collected = $4,
                metadata = jsonb_set(metadata, '{closeData}', $5::jsonb)
            WHERE position_id = $1
        `;

        // Execute async
        this.pool.query(query, [
            positionId,
            closeData.closePrice,
            closeData.pnl || 0,
            closeData.feesCollected || 0,
            JSON.stringify(closeData)
        ]).then(() => {
            logger.info(` Position closed: ${positionId}`);
        }).catch(error => {
            logger.error('Failed to close position:', error);
        });
    }

    /**
     * Update daily performance metrics
     * @param {string} strategyId - Strategy ID
     */
    async updatePerformanceMetrics(strategyId) {
        const query = `
            INSERT INTO performance_metrics (
                strategy_id, metric_date, total_trades, profitable_trades,
                total_volume_usd, total_fees_paid, total_fees_collected,
                realized_pnl, unrealized_pnl
            )
            SELECT 
                $1,
                CURRENT_DATE,
                COUNT(DISTINCT t.id),
                COUNT(DISTINCT t.id) FILTER (WHERE t.metadata->>'pnl' > '0'),
                COALESCE(SUM(t.value_usd), 0),
                COALESCE(SUM(t.fees), 0),
                COALESCE(SUM(p.fees_collected), 0),
                COALESCE(SUM((t.metadata->>'pnl')::decimal), 0),
                COALESCE(SUM(p.unrealized_pnl), 0)
            FROM trades t
            LEFT JOIN positions p ON p.strategy_id = $1 AND p.status = 'open'
            WHERE t.strategy_id = $1 
                AND DATE(t.executed_at) = CURRENT_DATE
            GROUP BY t.strategy_id
            ON CONFLICT (strategy_id, metric_date)
            DO UPDATE SET
                total_trades = EXCLUDED.total_trades,
                profitable_trades = EXCLUDED.profitable_trades,
                total_volume_usd = EXCLUDED.total_volume_usd,
                total_fees_paid = EXCLUDED.total_fees_paid,
                total_fees_collected = EXCLUDED.total_fees_collected,
                realized_pnl = EXCLUDED.realized_pnl,
                unrealized_pnl = EXCLUDED.unrealized_pnl
        `;

        // Execute async
        this.pool.query(query, [strategyId]).catch(error => {
            logger.error('Failed to update performance metrics:', error);
        });
    }

    /**
     * Get strategy by worker ID
     * @param {string} workerId - Worker ID
     * @returns {Promise<object>} Strategy data
     */
    async getStrategyByWorkerId(workerId) {
        const query = 'SELECT * FROM strategies WHERE worker_id = $1';
        const result = await this.pool.query(query, [workerId]);
        return result.rows[0];
    }

    /**
     * Get recent trades for a strategy
     * @param {string} strategyId - Strategy ID
     * @param {number} limit - Number of trades to return
     * @returns {Promise<array>} Recent trades
     */
    async getRecentTrades(strategyId, limit = 50) {
        const query = `
            SELECT * FROM trades 
            WHERE strategy_id = $1 
            ORDER BY executed_at DESC 
            LIMIT $2
        `;
        const result = await this.pool.query(query, [strategyId, limit]);
        return result.rows;
    }

    /**
     * Get open positions for a strategy
     * @param {string} strategyId - Strategy ID
     * @returns {Promise<array>} Open positions
     */
    async getOpenPositions(strategyId) {
        const query = `
            SELECT * FROM positions 
            WHERE strategy_id = $1 AND status = 'open'
            ORDER BY opened_at DESC
        `;
        const result = await this.pool.query(query, [strategyId]);
        return result.rows;
    }

    /**
     * Get performance summary for a strategy
     * @param {string} strategyId - Strategy ID
     * @param {number} days - Number of days to look back
     * @returns {Promise<object>} Performance summary
     */
    async getPerformanceSummary(strategyId, days = 30) {
        const query = `
            SELECT 
                COUNT(DISTINCT t.id) as total_trades,
                COUNT(DISTINCT t.id) FILTER (WHERE t.metadata->>'pnl' > '0') as profitable_trades,
                COALESCE(SUM(t.value_usd), 0) as total_volume,
                COALESCE(SUM(t.fees), 0) as total_fees_paid,
                COALESCE(SUM(p.fees_collected), 0) as total_fees_collected,
                COALESCE(SUM((t.metadata->>'pnl')::decimal), 0) as total_pnl,
                COALESCE(AVG((t.metadata->>'pnl')::decimal), 0) as avg_pnl_per_trade,
                COUNT(DISTINCT DATE(t.executed_at)) as active_days
            FROM trades t
            LEFT JOIN positions p ON p.strategy_id = t.strategy_id
            WHERE t.strategy_id = $1 
                AND t.executed_at >= CURRENT_DATE - INTERVAL '%s days'
        `;

        const result = await this.pool.query(query.replace('%s', days.toString()), [strategyId]);
        const summary = result.rows[0];
        
        // Calculate additional metrics
        summary.win_rate = summary.total_trades > 0 
            ? (summary.profitable_trades / summary.total_trades * 100).toFixed(2) 
            : 0;
        summary.net_pnl = summary.total_pnl - summary.total_fees_paid;
        
        return summary;
    }

    /**
     * Get trades for a specific strategy
     * @param {string} strategyId - Strategy ID
     * @param {Object} options - Query options
     * @returns {Promise<Array>} Array of trades
     */
    async getStrategyTrades(strategyId, options = {}) {
        const { limit = 100, offset = 0 } = options;
        
        const query = `
            SELECT 
                id,
                trade_type,
                exchange,
                symbol,
                side,
                size,
                price,
                value_usd,
                fees,
                metadata,
                executed_at,
                transaction_hash
            FROM trades
            WHERE strategy_id = $1
            ORDER BY executed_at DESC
            LIMIT $2 OFFSET $3
        `;
        
        try {
            const result = await this.pool.query(query, [strategyId, limit, offset]);
            return result.rows;
        } catch (error) {
            logger.error('Failed to get strategy trades:', error);
            throw error;
        }
    }

    /**
     * Get performance metrics for a specific strategy
     * @param {string} strategyId - Strategy ID
     * @returns {Promise<Object>} Performance metrics
     */
    async getStrategyMetrics(strategyId) {
        const query = `
            SELECT 
                s.strategy_id,
                s.strategy_type,
                s.pair,
                s.initial_capital,
                s.current_capital,
                s.status,
                s.created_at,
                COUNT(DISTINCT t.id) as total_trades,
                COUNT(DISTINCT t.id) FILTER (WHERE t.metadata->>'pnl' > '0') as profitable_trades,
                COALESCE(SUM(t.value_usd), 0) as total_volume_usd,
                COALESCE(SUM(t.fees), 0) as total_fees_paid,
                COALESCE(SUM(p.fees_collected), 0) as total_fees_collected,
                COALESCE(SUM((t.metadata->>'pnl')::decimal), 0) as total_realized_pnl,
                COALESCE(SUM(p.unrealized_pnl), 0) as total_unrealized_pnl,
                COUNT(DISTINCT p.position_id) FILTER (WHERE p.status = 'open') as open_positions,
                COUNT(DISTINCT p.position_id) FILTER (WHERE p.status = 'closed') as closed_positions
            FROM strategies s
            LEFT JOIN trades t ON t.strategy_id = s.strategy_id
            LEFT JOIN positions p ON p.strategy_id = s.strategy_id
            WHERE s.strategy_id = $1
            GROUP BY s.strategy_id, s.strategy_type, s.pair, s.initial_capital, 
                     s.current_capital, s.status, s.created_at
        `;
        
        try {
            const result = await this.pool.query(query, [strategyId]);
            if (result.rows.length === 0) {
                return null;
            }
            
            const metrics = result.rows[0];
            
            // Calculate additional metrics
            metrics.total_pnl = parseFloat(metrics.total_realized_pnl) + parseFloat(metrics.total_unrealized_pnl);
            metrics.roi_percentage = metrics.initial_capital > 0 
                ? (metrics.total_pnl / metrics.initial_capital) * 100 
                : 0;
            metrics.win_rate = metrics.total_trades > 0 
                ? (metrics.profitable_trades / metrics.total_trades) * 100 
                : 0;
            
            return metrics;
        } catch (error) {
            logger.error('Failed to get strategy metrics:', error);
            throw error;
        }
    }

    /**
     * Get positions for a specific strategy
     * @param {string} strategyId - Strategy ID
     * @param {string} status - Position status filter ('all', 'open', 'closed')
     * @returns {Promise<Array>} Array of positions
     */
    async getStrategyPositions(strategyId, status = 'all') {
        let query = `
            SELECT 
                position_id,
                exchange,
                symbol,
                side,
                size,
                entry_price,
                current_price,
                status,
                unrealized_pnl,
                fees_collected,
                metadata,
                opened_at,
                closed_at
            FROM positions
            WHERE strategy_id = $1
        `;
        
        const params = [strategyId];
        
        if (status !== 'all') {
            query += ' AND status = $2';
            params.push(status);
        }
        
        query += ' ORDER BY opened_at DESC';
        
        try {
            const result = await this.pool.query(query, params);
            return result.rows;
        } catch (error) {
            logger.error('Failed to get strategy positions:', error);
            throw error;
        }
    }

    /**
     * Clean up and close database connections
     */
    async close() {
        await this.pool.end();
        logger.info('Database connection pool closed');
    }
}

// Singleton instance
let dbInstance;

/**
 * Get database instance
 * @returns {TradeDatabaseService} Database service instance
 */
export function getTradeDatabase() {
    if (!dbInstance) {
        dbInstance = new TradeDatabaseService();
    }
    return dbInstance;
}