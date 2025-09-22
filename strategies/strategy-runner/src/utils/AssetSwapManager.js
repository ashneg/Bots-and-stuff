/**
 * Asset swap manager to handle Jupiter swaps with consistent error handling and logging
 */

export class AssetSwapManager {
    constructor(jupiterClient, logger) {
        this.jupiterClient = jupiterClient;
        this.logger = logger;
        this.swapCache = new Map(); // Cache recent swap quotes
    }
    
    /**
     * Perform asset swap with retry logic and error handling
     * @param {Object} params - Swap parameters
     * @returns {Promise<Object>} Swap result
     */
    async performSwap(params) {
        const {
            inputAsset,
            outputAsset,
            amount,
            slippage = 0.5,
            retries = 2,
            poolTokens = null
        } = params;
        
        // Validate parameters
        this.validateSwapParams(params);
        
        // Log swap intent (reduced verbosity)
        this.logger.debug(`Swap: ${amount} ${inputAsset}  ${outputAsset}`);
        
        let lastError;
        for (let attempt = 1; attempt <= retries; attempt++) {
            try {
                // Check SOL reserve if needed
                if (inputAsset === 'SOL') {
                    await this.checkSolReserve(amount);
                }
                
                // Execute swap
                const result = await this.executeSwap({
                    inputAsset,
                    outputAsset,
                    amount,
                    slippage,
                    poolTokens
                });
                
                // Log success only for significant swaps
                if (amount > 0.1) {
                    this.logger.info(` Swap completed: ${amount} ${inputAsset}  ${result.outputAmount} ${outputAsset}`);
                }
                
                return result;
                
            } catch (error) {
                lastError = error;
                
                if (attempt < retries) {
                    this.logger.debug(`Swap attempt ${attempt} failed, retrying...`);
                    await this.delay(1000 * attempt); // Exponential backoff
                }
            }
        }
        
        // All retries failed
        this.logger.error(`Error: Swap failed after ${retries} attempts`, {
            inputAsset,
            outputAsset,
            amount,
            error: lastError.message
        });
        
        throw lastError;
    }
    
    /**
     * Execute the actual swap
     * @param {Object} params - Swap execution parameters
     * @returns {Promise<Object>} Swap result
     */
    async executeSwap({ inputAsset, outputAsset, amount, slippage, poolTokens }) {
        // For Meteora LP withdrawal, use pool tokens
        if (poolTokens && poolTokens.length > 0) {
            const swapResult = await this.jupiterClient.swapWithRetry(
                inputAsset,
                outputAsset,
                amount,
                slippage,
                2,
                poolTokens
            );
            
            return {
                ...swapResult,
                inputAmount: amount,
                outputAmount: swapResult.outputAmount || swapResult.swapAmount
            };
        }
        
        // Regular swap
        const swapResult = await this.jupiterClient.swap(
            inputAsset,
            outputAsset,
            amount,
            slippage
        );
        
        return {
            ...swapResult,
            inputAmount: amount,
            outputAmount: swapResult.outputAmount || swapResult.swapAmount
        };
    }
    
    /**
     * Perform multiple swaps in sequence
     * @param {Array<Object>} swaps - Array of swap parameters
     * @returns {Promise<Array<Object>>} Array of swap results
     */
    async performMultipleSwaps(swaps) {
        const results = [];
        
        for (const swap of swaps) {
            try {
                const result = await this.performSwap(swap);
                results.push({ success: true, ...result });
            } catch (error) {
                results.push({ 
                    success: false, 
                    error: error.message,
                    ...swap 
                });
            }
        }
        
        return results;
    }
    
    /**
     * Convert all assets to a target asset
     * @param {Array<Object>} assets - Assets to convert
     * @param {string} targetAsset - Target asset symbol
     * @param {number} slippage - Max slippage
     * @returns {Promise<Object>} Conversion results
     */
    async convertAllToAsset(assets, targetAsset, slippage = 0.5) {
        const conversions = [];
        let totalConverted = 0;
        
        for (const asset of assets) {
            if (asset.symbol === targetAsset || asset.amount < 0.0001) {
                continue;
            }
            
            try {
                const result = await this.performSwap({
                    inputAsset: asset.symbol,
                    outputAsset: targetAsset,
                    amount: asset.amount,
                    slippage
                });
                
                conversions.push(result);
                totalConverted += result.outputAmount;
                
            } catch (error) {
                this.logger.warn(`Failed to convert ${asset.amount} ${asset.symbol}`, error.message);
            }
        }
        
        return {
            conversions,
            totalConverted,
            targetAsset
        };
    }
    
    /**
     * Swap half of an asset to another asset (for LP preparation)
     * @param {Object} params - Swap parameters
     * @returns {Promise<Object>} Split result
     */
    async swapHalfForLP(params) {
        const { asset, amount, targetAsset, slippage = 0.5 } = params;
        
        const halfAmount = amount / 2;
        
        this.logger.info(`Preparing LP: Swapping ${halfAmount} ${asset} to ${targetAsset}`);
        
        const swapResult = await this.performSwap({
            inputAsset: asset,
            outputAsset: targetAsset,
            amount: halfAmount,
            slippage
        });
        
        return {
            originalAsset: asset,
            originalAmount: halfAmount,
            swappedAsset: targetAsset,
            swappedAmount: swapResult.outputAmount,
            txId: swapResult.txId
        };
    }
    
    /**
     * Validate swap parameters
     * @param {Object} params - Parameters to validate
     * @throws {Error} If validation fails
     */
    validateSwapParams({ inputAsset, outputAsset, amount }) {
        if (!inputAsset || !outputAsset) {
            throw new Error('Input and output assets are required');
        }
        
        if (inputAsset === outputAsset) {
            throw new Error('Input and output assets must be different');
        }
        
        if (!amount || amount <= 0) {
            throw new Error('Amount must be greater than 0');
        }
        
        if (amount < 0.0001) {
            throw new Error('Amount too small for swap');
        }
    }
    
    /**
     * Check SOL reserve before swapping
     * @param {number} amount - Amount to swap
     * @throws {Error} If insufficient SOL reserve
     */
    async checkSolReserve(amount) {
        const balances = await this.jupiterClient.getTokenBalances();
        const solBalance = balances.find(b => b.symbol === 'SOL')?.amount || 0;
        const minReserve = 0.05; // Keep 0.05 SOL for fees
        
        if (solBalance - amount < minReserve) {
            throw new Error(
                `Insufficient SOL: have ${solBalance}, need ${amount} + ${minReserve} reserve`
            );
        }
    }
    
    /**
     * Delay helper for retries
     * @param {number} ms - Milliseconds to delay
     * @returns {Promise<void>}
     */
    delay(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }
}

/**
 * Create asset swap manager instance
 * @param {Object} jupiterClient - Jupiter client instance
 * @param {Object} logger - Logger instance
 * @returns {AssetSwapManager} Asset swap manager
 */
export function createAssetSwapManager(jupiterClient, logger) {
    return new AssetSwapManager(jupiterClient, logger);
}