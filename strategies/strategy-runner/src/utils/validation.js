/**
 * Common validation utilities
 */

/**
 * Safely parse a float value with validation
 * @param {*} value - Value to parse
 * @param {number} defaultValue - Default value if parsing fails
 * @param {string} fieldName - Field name for error messages
 * @returns {number} Parsed float value
 */
export function safeParseFloat(value, defaultValue = 0, fieldName = 'value') {
    if (value === null || value === undefined || value === '') {
        return defaultValue;
    }

    const parsed = parseFloat(value);
    
    if (isNaN(parsed)) {
        console.warn(`Invalid numeric value for ${fieldName}: ${value}, using default: ${defaultValue}`);
        return defaultValue;
    }

    return parsed;
}

/**
 * Validate required fields in an object
 * @param {object} obj - Object to validate
 * @param {string[]} requiredFields - Array of required field names
 * @param {string} context - Context for error message
 * @throws {Error} If any required field is missing
 */
export function validateRequired(obj, requiredFields, context = 'Object') {
    const missing = requiredFields.filter(field => {
        const value = field.split('.').reduce((o, k) => o?.[k], obj);
        return value === null || value === undefined || value === '';
    });

    if (missing.length > 0) {
        throw new Error(`${context} missing required fields: ${missing.join(', ')}`);
    }
}

/**
 * Validate numeric range
 * @param {number} value - Value to validate
 * @param {number} min - Minimum value (inclusive)
 * @param {number} max - Maximum value (inclusive)
 * @param {string} fieldName - Field name for error message
 * @throws {Error} If value is out of range
 */
export function validateRange(value, min, max, fieldName = 'Value') {
    if (value < min || value > max) {
        throw new Error(`${fieldName} must be between ${min} and ${max}, got ${value}`);
    }
}

/**
 * Validate positive number
 * @param {number} value - Value to validate
 * @param {string} fieldName - Field name for error message
 * @throws {Error} If value is not positive
 */
export function validatePositive(value, fieldName = 'Value') {
    if (value <= 0) {
        throw new Error(`${fieldName} must be positive, got ${value}`);
    }
}

/**
 * Validate wallet address format
 * @param {string} address - Wallet address to validate
 * @returns {boolean} True if valid
 */
export function isValidSolanaAddress(address) {
    if (!address || typeof address !== 'string') {
        return false;
    }
    // Solana addresses are base58 encoded and typically 32-44 characters
    const base58Regex = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
    return base58Regex.test(address);
}

/**
 * Validate transaction hash format
 * @param {string} hash - Transaction hash to validate
 * @returns {boolean} True if valid
 */
export function isValidTransactionHash(hash) {
    if (!hash || typeof hash !== 'string') {
        return false;
    }
    // Solana transaction signatures are base58 encoded and typically 88 characters
    const base58Regex = /^[1-9A-HJ-NP-Za-km-z]{87,88}$/;
    return base58Regex.test(hash);
}

/**
 * Format and validate API response
 * @param {object} response - API response object
 * @param {string[]} requiredFields - Required fields in response
 * @returns {object} Validated response
 * @throws {Error} If response is invalid
 */
export function validateApiResponse(response, requiredFields = []) {
    if (!response) {
        throw new Error('Empty API response');
    }

    if (response.error) {
        throw new Error(response.error);
    }

    if (requiredFields.length > 0) {
        validateRequired(response, requiredFields, 'API response');
    }

    return response;
}

/**
 * Convert and validate basis points
 * @param {number} percentage - Percentage value (0-100)
 * @returns {number} Basis points (0-10000)
 */
export function percentageToBps(percentage) {
    validateRange(percentage, 0, 100, 'Percentage');
    return Math.round(percentage * 100);
}

/**
 * Convert basis points to percentage
 * @param {number} bps - Basis points (0-10000)
 * @returns {number} Percentage (0-100)
 */
export function bpsToPercentage(bps) {
    validateRange(bps, 0, 10000, 'Basis points');
    return bps / 100;
}