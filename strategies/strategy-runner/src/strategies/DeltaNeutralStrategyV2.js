/**
 * Delta Neutral Strategy V2 - Refactored with reduced repetition
 * Proper flow: 50/50 swap  Meteora LP  Lighter hedge  WebSocket monitoring
 */

import { StrategyBaseEnhanced } from '../core/StrategyBaseEnhanced.js';
import JupiterClient from '../jupiterClient.js';
import { getTradeDatabase } from '../services/TradeDatabaseService.js';
import { createAssetSwapManager } from '../utils/AssetSwapManager.js';

export class DeltaNeutralStrategyV2 extends StrategyBaseEnhanced {
    constructor(config, logger, exchangeService, monitoringService) {
        super(config, logger, exchangeService);
        
        this.monitoringService = monitoringService;
        this.jupiterClient = new JupiterClient();
        this.swapManager = createAssetSwapManager(this.jupiterClient, this.logger);
        
        // Initialize trade database
        this.tradeDb = getTradeDatabase();
        
        // Strategy-specific state
        this.strategyState = {
            meteoraPosition: null,
            lighterPosition: null,
            rangeUpper: 0,
            rangeLower: 0,
            currentPrice: 0,
            lastRebalance: null,
            originalAsset: null,
            originalAmount: 0,
            meteoraAmount: 0,
            lighterAmount: 0,
            isMonitoring: false,
            executionState: {
                swapCompleted: false,
                meteoraPositionOpened: false,
                lighterPositionOpened: false,
                swapTxId: null,
                swapOutputAmount: null
            },
            strategyDbId: null
        };
        
        // Setup monitoring callbacks
        this.setupMonitoringCallbacks();
    }
    
    /**
     * Get default configuration for this strategy
     */
    getDefaultConfig() {
        return {
            ...super.getDefaultConfig(),
            pair: 'SOL/USDC',
            rangePercent: 5,
            originalAsset: 'SOL',
            originalAmount: 2.0,
            targetQuoteAsset: 'USDC',
            lighterInstrument: 'SOL-PERP',
            maxSlippage: 0.5
        };
    }
    
    /**
     * Strategy-specific initialization
     */
    async onInitialize() {
        // Register strategy in database
        try {
            this.strategyState.strategyDbId = await this.tradeDb.registerStrategy({
                workerId: this.config.workerId || 'unknown',
                strategyType: 'delta-neutral-v2',
                pair: this.config.pair,
                poolAddress: this.config.poolAddress,
                lighterInstrument: this.config.lighterInstrument,
                initialCapital: this.config.originalAmount,
                status: 'active',
                config: this.config
            });
            this.logger.info('Strategy registered', { strategyId: this.strategyState.strategyDbId });
        } catch (dbError) {
            this.logger.warn('Failed to register strategy in database', dbError);
        }
        
        // Store initial state
        this.strategyState.originalAsset = this.config.originalAsset;
        this.strategyState.originalAmount = this.config.originalAmount;
        
        // Setup price monitoring
        this.setupMonitoring();
    }
    
    /**
     * Main execution logic
     */
    async onExecute() {
        // Check if already initialized
        if (this.strategyState.executionState.lighterPositionOpened) {
            this.logger.debug('Strategy already initialized, monitoring...');
            return { status: 'monitoring' };
        }
        
        // Execute strategy setup in order
        const steps = [
            { name: 'swap', handler: () => this.executeSwap() },
            { name: 'meteora', handler: () => this.openMeteoraPosition() },
            { name: 'lighter', handler: () => this.openLighterPosition() }
        ];
        
        for (const step of steps) {
            if (!this.shouldExecuteStep(step.name)) {
                continue;
            }
            
            try {
                await step.handler();
                this.markStepCompleted(step.name);
            } catch (error) {
                this.logger.error(`Step ${step.name} failed`, error);
                throw error;
            }
        }
        
        // Start monitoring if all positions opened
        if (this.strategyState.executionState.lighterPositionOpened) {
            await this.startPriceMonitoring();
        }
        
        return {
            status: 'positions_opened',
            meteora: this.strategyState.meteoraPosition,
            lighter: this.strategyState.lighterPosition
        };
    }
    
    /**
     * Execute asset swap for LP preparation
     */
    async executeSwap() {
        const swapAmount = this.config.originalAmount / 2;
        
        const swapResult = await this.swapManager.swapHalfForLP({
            asset: this.config.originalAsset,
            amount: this.config.originalAmount,
            targetAsset: this.config.targetQuoteAsset,
            slippage: this.config.maxSlippage
        });
        
        this.strategyState.executionState.swapTxId = swapResult.txId;
        this.strategyState.executionState.swapOutputAmount = swapResult.swappedAmount;
        
        this.logger.info('Asset swap completed', {
            originalAmount: swapResult.originalAmount,
            swappedAmount: swapResult.swappedAmount
        });
    }
    
    /**
     * Open Meteora LP position
     */
    async openMeteoraPosition() {
        const solAmount = this.config.originalAmount / 2;
        const usdcAmount = this.strategyState.executionState.swapOutputAmount;
        
        const poolAddress = this.config.poolAddress;
        const lowerPrice = this.strategyState.currentPrice * (1 - this.config.rangePercent / 100);
        const upperPrice = this.strategyState.currentPrice * (1 + this.config.rangePercent / 100);
        
        const position = await this.exchangeService.openMeteoraPosition({
            poolAddress,
            lowerPrice,
            upperPrice,
            amounts: [solAmount, usdcAmount]
        });
        
        this.strategyState.meteoraPosition = position;
        this.strategyState.rangeUpper = upperPrice;
        this.strategyState.rangeLower = lowerPrice;
        
        this.logger.info('Meteora position opened', {
            range: `${lowerPrice.toFixed(2)} - ${upperPrice.toFixed(2)}`,
            lpTokens: position.lpTokensReceived
        });
    }
    
    /**
     * Open Lighter hedge position
     */
    async openLighterPosition() {
        const hedgeAmount = this.config.originalAmount / 2;
        
        const position = await this.exchangeService.openLighterShort({
            pair: this.config.lighterInstrument,
            amount: hedgeAmount
        });
        
        this.strategyState.lighterPosition = position;
        this.strategyState.lighterAmount = hedgeAmount;
        
        this.logger.info('Lighter hedge opened', {
            amount: hedgeAmount,
            positionId: position.positionId
        });
    }
    
    /**
     * Handle rebalancing logic
     */
    async handleRebalance() {
        try {
            this.logger.info('Executing rebalance...');
            
            // Close positions
            await this.closeAllPositions();
            
            // Convert all assets back to original
            const balances = await this.jupiterClient.getTokenBalances();
            const conversionResult = await this.swapManager.convertAllToAsset(
                balances,
                this.strategyState.originalAsset,
                this.config.maxSlippage
            );
            
            this.logger.info('Assets consolidated', {
                totalAmount: conversionResult.totalConverted,
                targetAsset: conversionResult.targetAsset
            });
            
            // Reset execution state for re-opening
            this.resetExecutionState();
            
            // Re-execute strategy
            await this.onExecute();
            
            this.strategyState.lastRebalance = Date.now();
            
        } catch (error) {
            this.logger.error('Rebalance failed', error);
            throw error;
        }
    }
    
    /**
     * Close all positions implementation
     */
    async onClosePosition(position) {
        if (position.type === 'meteora') {
            await this.exchangeService.closeMeteoraPosition({
                positionId: position.positionId,
                removeAllLiquidity: true
            });
        } else if (position.type === 'lighter') {
            await this.exchangeService.closeLighterPosition({
                positionId: position.positionId
            });
        }
    }
    
    /**
     * Setup monitoring callbacks
     */
    setupMonitoringCallbacks() {
        if (!this.monitoringService) return;
        
        this.monitoringService.on('price-update', (data) => {
            if (data.pair === this.config.pair) {
                this.strategyState.currentPrice = data.price;
                this.checkRebalanceConditions();
            }
        });
        
        this.monitoringService.on('rebalance-needed', () => {
            if (!this.state.isExecuting) {
                this.handleRebalance().catch(error => {
                    this.logger.error('Rebalance triggered by monitoring failed', error);
                });
            }
        });
    }
    
    /**
     * Start price monitoring
     */
    async startPriceMonitoring() {
        if (this.strategyState.isMonitoring) return;
        
        const monitoringParams = {
            strategyId: this.config.workerId,
            pair: this.config.pair,
            rangeUpper: this.strategyState.rangeUpper,
            rangeLower: this.strategyState.rangeLower,
            currentPrice: this.strategyState.currentPrice
        };
        
        await this.monitoringService.startMonitoring(monitoringParams);
        this.strategyState.isMonitoring = true;
        
        this.logger.info('Price monitoring started');
    }
    
    /**
     * Check if rebalance is needed
     */
    checkRebalanceConditions() {
        const { currentPrice, rangeLower, rangeUpper } = this.strategyState;
        
        if (currentPrice <= rangeLower || currentPrice >= rangeUpper) {
            this.logger.info('Price outside range, rebalance needed', {
                currentPrice,
                range: `${rangeLower} - ${rangeUpper}`
            });
            
            this.emit('rebalance-needed');
        }
    }
    
    /**
     * Setup price monitoring
     */
    setupMonitoring() {
        // Fetch initial price
        this.fetchCurrentPrice().catch(error => {
            this.logger.error('Failed to fetch initial price', error);
        });
    }
    
    /**
     * Fetch current price
     */
    async fetchCurrentPrice() {
        try {
            const price = await this.exchangeService.getCurrentPrice(this.config.pair);
            this.strategyState.currentPrice = price;
            return price;
        } catch (error) {
            this.logger.error('Failed to fetch price', error);
            throw error;
        }
    }
    
    /**
     * Helper to check if step should be executed
     */
    shouldExecuteStep(stepName) {
        const stateMap = {
            'swap': !this.strategyState.executionState.swapCompleted,
            'meteora': !this.strategyState.executionState.meteoraPositionOpened,
            'lighter': !this.strategyState.executionState.lighterPositionOpened
        };
        
        return stateMap[stepName] || false;
    }
    
    /**
     * Mark step as completed
     */
    markStepCompleted(stepName) {
        const stateMap = {
            'swap': () => this.strategyState.executionState.swapCompleted = true,
            'meteora': () => this.strategyState.executionState.meteoraPositionOpened = true,
            'lighter': () => this.strategyState.executionState.lighterPositionOpened = true
        };
        
        if (stateMap[stepName]) {
            stateMap[stepName]();
        }
    }
    
    /**
     * Reset execution state for re-opening positions
     */
    resetExecutionState() {
        this.strategyState.executionState = {
            swapCompleted: false,
            meteoraPositionOpened: false,
            lighterPositionOpened: false,
            swapTxId: null,
            swapOutputAmount: null
        };
    }
    
    /**
     * Strategy cleanup
     */
    async onStop() {
        // Stop monitoring
        if (this.strategyState.isMonitoring) {
            await this.monitoringService.stopMonitoring(this.config.workerId);
            this.strategyState.isMonitoring = false;
        }
        
        // Update database
        if (this.strategyState.strategyDbId) {
            try {
                await this.tradeDb.updateStrategyStatus(
                    this.strategyState.strategyDbId,
                    'stopped'
                );
            } catch (error) {
                this.logger.warn('Failed to update strategy status', error);
            }
        }
    }
}