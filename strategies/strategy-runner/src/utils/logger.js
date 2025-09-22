/**
 * Enhanced logger utility with support for multiple loggers
 */
export function createLogger(name = 'default') {
  const prefix = `[${name}]`;
  
  return {
    info: (message, data = {}) => {
      const timestamp = new Date().toISOString();
      if (typeof data === 'object' && Object.keys(data).length > 0) {
        console.log(`[${timestamp}] INFO: ${prefix} ${message}`, data);
      } else {
        console.log(`[${timestamp}] INFO: ${prefix} ${message}`);
      }
    },
    
    warn: (message, data = {}) => {
      const timestamp = new Date().toISOString();
      if (typeof data === 'object' && Object.keys(data).length > 0) {
        console.warn(`[${timestamp}] WARN: ${prefix} ${message}`, data);
      } else {
        console.warn(`[${timestamp}] WARN: ${prefix} ${message}`);
      }
    },
    
    error: (message, error = {}) => {
      const timestamp = new Date().toISOString();
      if (error instanceof Error) {
        console.error(`[${timestamp}] ERROR: ${prefix} ${message}`, error.message, error.stack);
      } else if (typeof error === 'object' && Object.keys(error).length > 0) {
        console.error(`[${timestamp}] ERROR: ${prefix} ${message}`, error);
      } else {
        console.error(`[${timestamp}] ERROR: ${prefix} ${message}`);
      }
    },
    
    debug: (message, data = {}) => {
      if (process.env.NODE_ENV !== 'production') {
        const timestamp = new Date().toISOString();
        if (typeof data === 'object' && Object.keys(data).length > 0) {
          console.debug(`[${timestamp}] DEBUG: ${prefix} ${message}`, data);
        } else {
          console.debug(`[${timestamp}] DEBUG: ${prefix} ${message}`);
        }
      }
    }
  };
}

// Default logger for backward compatibility
const logger = createLogger('default');
export default logger;