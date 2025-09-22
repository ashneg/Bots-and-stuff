import dotenv from 'dotenv';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { Connection, PublicKey } from '@solana/web3.js';
import dlmmModule from '@meteora-ag/dlmm';
import logger from './utils/logger.js';

const DLMM = dlmmModule.default;

// Get current directory and load environment variables
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
dotenv.config({ path: join(__dirname, '../../../.env') });

async function checkMethods() {
  try {
    const connection = new Connection(process.env.SOLANA_RPC_URL);
    const poolAddress = '5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6';
    
    const dlmmPool = await DLMM.create(connection, new PublicKey(poolAddress));
    
    logger.info('Available methods on DLMM pool:');
    
    // Check methods that contain 'initializePosition' or 'addLiquidity'
    const methods = Object.getOwnPropertyNames(Object.getPrototypeOf(dlmmPool));
    const relevantMethods = methods.filter(method => 
      method.includes('initialize') || 
      method.includes('liquidity') || 
      method.includes('position') ||
      method.includes('bin')
    );
    
    relevantMethods.forEach(method => {
      logger.info(`- ${method}`);
    });
    
    // Also check static methods
    logger.info('\nStatic methods on DLMM:');
    const staticMethods = Object.getOwnPropertyNames(DLMM).filter(method => 
      typeof DLMM[method] === 'function'
    );
    
    staticMethods.forEach(method => {
      logger.info(`- DLMM.${method}`);
    });
    
  } catch (error) {
    logger.error('Error:', error);
  }
}

checkMethods();