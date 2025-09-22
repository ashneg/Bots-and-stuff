const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');

/**
 * Authentication service for JWT token generation and validation
 * Handles user authentication, token management, and password hashing
 */
class AuthService {
  constructor() {
    // JWT configuration from environment variables
    this.jwtSecret = process.env.JWT_SECRET || 'your-jwt-secret-key-change-this-in-production';
    this.jwtExpiresIn = process.env.JWT_EXPIRES_IN || '24h';
    this.refreshSecret = process.env.JWT_REFRESH_SECRET || 'your-refresh-secret-key-change-this-in-production';
    this.refreshExpiresIn = process.env.JWT_REFRESH_EXPIRES_IN || '7d';
    
    // Password from environment variable (replaces hardcoded password)
    this.adminPassword = process.env.ADMIN_PASSWORD;
    
    // Validate required environment variables
    if (!this.adminPassword) {
      console.error('WARNING: ADMIN_PASSWORD environment variable not set');
    }
  }

  /**
   * Generates a JWT access token for authenticated users
   * @param {Object} payload - User data to include in token
   * @returns {string} JWT access token
   */
  generateAccessToken(payload) {
    return jwt.sign(payload, this.jwtSecret, {
      expiresIn: this.jwtExpiresIn,
      issuer: 'fidi-finance',
      audience: 'fidi-api'
    });
  }

  /**
   * Generates a JWT refresh token for token renewal
   * @param {Object} payload - User data to include in token
   * @returns {string} JWT refresh token
   */
  generateRefreshToken(payload) {
    return jwt.sign(payload, this.refreshSecret, {
      expiresIn: this.refreshExpiresIn,
      issuer: 'fidi-finance',
      audience: 'fidi-api'
    });
  }

  /**
   * Verifies and decodes a JWT access token
   * @param {string} token - JWT token to verify
   * @returns {Object} Decoded token payload
   * @throws {Error} If token is invalid or expired
   */
  verifyAccessToken(token) {
    try {
      return jwt.verify(token, this.jwtSecret, {
        issuer: 'fidi-finance',
        audience: 'fidi-api'
      });
    } catch (error) {
      throw new Error(`Invalid access token: ${error.message}`);
    }
  }

  /**
   * Verifies and decodes a JWT refresh token
   * @param {string} token - JWT refresh token to verify
   * @returns {Object} Decoded token payload
   * @throws {Error} If token is invalid or expired
   */
  verifyRefreshToken(token) {
    try {
      return jwt.verify(token, this.refreshSecret, {
        issuer: 'fidi-finance',
        audience: 'fidi-api'
      });
    } catch (error) {
      throw new Error(`Invalid refresh token: ${error.message}`);
    }
  }

  /**
   * Hashes a password using bcrypt
   * @param {string} password - Plain text password
   * @returns {Promise<string>} Hashed password
   */
  async hashPassword(password) {
    const saltRounds = 10;
    return bcrypt.hash(password, saltRounds);
  }

  /**
   * Compares a plain text password with a hashed password
   * @param {string} password - Plain text password
   * @param {string} hash - Hashed password
   * @returns {Promise<boolean>} True if passwords match
   */
  async comparePassword(password, hash) {
    return bcrypt.compare(password, hash);
  }

  /**
   * Authenticates admin user with password
   * @param {string} password - Admin password
   * @returns {Object} Authentication result with tokens
   */
  async authenticateAdmin(password) {
    // Check if admin password is configured
    if (!this.adminPassword) {
      throw new Error('Admin authentication not configured. Set ADMIN_PASSWORD environment variable.');
    }
    
    // Verify password
    if (password !== this.adminPassword) {
      throw new Error('Invalid admin password');
    }
    
    // Generate tokens
    const payload = {
      userId: 'admin',
      role: 'admin',
      timestamp: Date.now()
    };
    
    const accessToken = this.generateAccessToken(payload);
    const refreshToken = this.generateRefreshToken(payload);
    
    return {
      success: true,
      accessToken,
      refreshToken,
      expiresIn: this.jwtExpiresIn,
      tokenType: 'Bearer'
    };
  }

  /**
   * Refreshes access token using refresh token
   * @param {string} refreshToken - Valid refresh token
   * @returns {Object} New access token
   */
  async refreshAccessToken(refreshToken) {
    try {
      // Verify refresh token
      const decoded = this.verifyRefreshToken(refreshToken);
      
      // Generate new access token with same payload
      const payload = {
        userId: decoded.userId,
        role: decoded.role,
        timestamp: Date.now()
      };
      
      const accessToken = this.generateAccessToken(payload);
      
      return {
        success: true,
        accessToken,
        expiresIn: this.jwtExpiresIn,
        tokenType: 'Bearer'
      };
    } catch (error) {
      throw new Error(`Token refresh failed: ${error.message}`);
    }
  }

  /**
   * Extracts token from Authorization header
   * @param {string} authHeader - Authorization header value
   * @returns {string|null} Extracted token or null
   */
  extractTokenFromHeader(authHeader) {
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return null;
    }
    return authHeader.substring(7);
  }
}

// Export singleton instance
module.exports = new AuthService();