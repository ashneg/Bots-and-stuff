import { createLogger } from './logger.js';

const logger = createLogger('retry-manager');

/**
 * Unified retry manager for handling retries with exponential backoff
 */
export class RetryManager {
    constructor(options = {}) {
        this.maxRetries = options.maxRetries || 3;
        this.initialDelay = options.initialDelay || 1000;
        this.maxDelay = options.maxDelay || 30000;
        this.backoffMultiplier = options.backoffMultiplier || 2;
        this.shouldRetry = options.shouldRetry || this.defaultShouldRetry;
    }

    defaultShouldRetry(error, attempt) {
        // Don't retry on client errors (4xx)
        if (error.statusCode && error.statusCode >= 400 && error.statusCode < 500) {
            return false;
        }
        return attempt < this.maxRetries;
    }

    async execute(operation, context = '') {
        let lastError;
        
        for (let attempt = 1; attempt <= this.maxRetries; attempt++) {
            try {
                return await operation();
            } catch (error) {
                lastError = error;
                
                if (!this.shouldRetry(error, attempt)) {
                    throw error;
                }

                if (attempt < this.maxRetries) {
                    const delay = Math.min(
                        this.initialDelay * Math.pow(this.backoffMultiplier, attempt - 1),
                        this.maxDelay
                    );
                    
                    logger.warn(`${context} Attempt ${attempt} failed, retrying in ${delay}ms`, {
                        error: error.message,
                        attempt,
                        nextDelay: delay
                    });
                    
                    await this.sleep(delay);
                }
            }
        }

        throw lastError;
    }

    sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }
}

/**
 * Create a retry manager with transaction-specific settings
 */
export function createTransactionRetryManager() {
    return new RetryManager({
        maxRetries: 5,
        initialDelay: 2000,
        maxDelay: 60000,
        shouldRetry: (error, attempt) => {
            // Retry on network errors or specific Solana errors
            const retryableErrors = [
                'blockhash not found',
                'Blockhash not found',
                'Transaction simulation failed',
                'insufficient funds',
                'AccountNotFound'
            ];
            
            const shouldRetry = retryableErrors.some(msg => 
                error.message?.toLowerCase().includes(msg.toLowerCase())
            );
            
            return shouldRetry && attempt < 5;
        }
    });
}

/**
 * Simple retry function for basic operations
 */
export async function retry(operation, options = {}) {
    const manager = new RetryManager(options);
    return manager.execute(operation, options.context || 'Operation');
}