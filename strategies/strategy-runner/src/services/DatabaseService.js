import pg from 'pg';
import logger from '../utils/logger.js';

const { Pool } = pg;

class DatabaseService {
  constructor() {
    this.pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
    });
  }

  async saveMetrics(metrics) {
    try {
      const query = `
        INSERT INTO strategy_metrics 
        (balance_sol, balance_usdt, position_value, pnl, range_lower, range_upper, current_price)
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        RETURNING id, timestamp
      `;
      
      const values = [
        metrics.balanceSol || 0,
        metrics.balanceUsdt || 0,
        metrics.positionValue || 0,
        metrics.pnl || 0,
        metrics.rangeLower || 0,
        metrics.rangeUpper || 0,
        metrics.currentPrice || 0
      ];
      
      const result = await this.pool.query(query, values);
      logger.info('Metrics saved', { id: result.rows[0].id });
      
      return result.rows[0];
    } catch (error) {
      logger.error('Failed to save metrics:', error);
      throw error;
    }
  }

  async updateStrategyStatus(status) {
    try {
      const query = `
        UPDATE strategy_config 
        SET status = $1, 
            stopped_at = ${status === 'stopped' ? 'NOW()' : 'NULL'}
        WHERE id = 1
      `;
      
      await this.pool.query(query, [status]);
      logger.info('Strategy status updated', { status });
    } catch (error) {
      logger.error('Failed to update strategy status:', error);
      throw error;
    }
  }

  async getStrategyConfig() {
    try {
      const query = 'SELECT * FROM strategy_config WHERE id = 1';
      const result = await this.pool.query(query);
      
      if (result.rows.length === 0) {
        return null;
      }
      
      const config = result.rows[0];
      return {
        pair: config.pair,
        positionSize: parseFloat(config.position_size),
        rangePercent: parseFloat(config.range_percent),
        status: config.status,
        startedAt: config.started_at,
        stoppedAt: config.stopped_at
      };
    } catch (error) {
      logger.error('Failed to get strategy config:', error);
      throw error;
    }
  }

  async getLatestMetrics() {
    try {
      const query = `
        SELECT * FROM strategy_metrics 
        ORDER BY timestamp DESC 
        LIMIT 1
      `;
      
      const result = await this.pool.query(query);
      
      if (result.rows.length === 0) {
        return null;
      }
      
      const metrics = result.rows[0];
      return {
        balanceSol: parseFloat(metrics.balance_sol),
        balanceUsdt: parseFloat(metrics.balance_usdt),
        positionValue: parseFloat(metrics.position_value),
        pnl: parseFloat(metrics.pnl),
        rangeLower: parseFloat(metrics.range_lower),
        rangeUpper: parseFloat(metrics.range_upper),
        currentPrice: parseFloat(metrics.current_price),
        timestamp: metrics.timestamp
      };
    } catch (error) {
      logger.error('Failed to get latest metrics:', error);
      throw error;
    }
  }

  async getMetricsHistory(hours = 24) {
    try {
      const query = `
        SELECT * FROM strategy_metrics 
        WHERE timestamp > NOW() - INTERVAL '${hours} hours'
        ORDER BY timestamp ASC
      `;
      
      const result = await this.pool.query(query);
      
      return result.rows.map(row => ({
        balanceSol: parseFloat(row.balance_sol),
        balanceUsdt: parseFloat(row.balance_usdt),
        positionValue: parseFloat(row.position_value),
        pnl: parseFloat(row.pnl),
        rangeLower: parseFloat(row.range_lower),
        rangeUpper: parseFloat(row.range_upper),
        currentPrice: parseFloat(row.current_price),
        timestamp: row.timestamp
      }));
    } catch (error) {
      logger.error('Failed to get metrics history:', error);
      throw error;
    }
  }

  async close() {
    await this.pool.end();
  }
}

export default DatabaseService;