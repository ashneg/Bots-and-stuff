const authService = require('../services/authService');

/**
 * Authentication middleware for protecting API endpoints
 * Validates JWT tokens and attaches user information to requests
 */
const authMiddleware = (req, res, next) => {
  try {
    // Extract token from Authorization header
    const authHeader = req.headers.authorization;
    const token = authService.extractTokenFromHeader(authHeader);
    
    if (!token) {
      return res.status(401).json({
        success: false,
        error: 'No authentication token provided'
      });
    }
    
    // Verify token
    const decoded = authService.verifyAccessToken(token);
    
    // Attach user information to request
    req.user = {
      userId: decoded.userId,
      role: decoded.role,
      timestamp: decoded.timestamp
    };
    
    // Continue to next middleware/route handler
    next();
  } catch (error) {
    console.error('Authentication error:', error.message);
    
    // Check if token is expired
    if (error.message.includes('expired')) {
      return res.status(401).json({
        success: false,
        error: 'Authentication token expired',
        code: 'TOKEN_EXPIRED'
      });
    }
    
    return res.status(401).json({
      success: false,
      error: 'Invalid authentication token'
    });
  }
};

/**
 * Optional authentication middleware
 * Allows requests to proceed even without valid token
 * but attaches user info if token is valid
 */
const optionalAuthMiddleware = (req, res, next) => {
  try {
    // Extract token from Authorization header
    const authHeader = req.headers.authorization;
    const token = authService.extractTokenFromHeader(authHeader);
    
    if (token) {
      // Verify token if provided
      const decoded = authService.verifyAccessToken(token);
      
      // Attach user information to request
      req.user = {
        userId: decoded.userId,
        role: decoded.role,
        timestamp: decoded.timestamp
      };
    }
    
    // Continue regardless of authentication status
    next();
  } catch (error) {
    // Log error but continue without user context
    console.error('Optional auth error:', error.message);
    next();
  }
};

/**
 * Role-based authorization middleware
 * Checks if authenticated user has required role
 * @param {string[]} allowedRoles - Array of allowed roles
 */
const requireRole = (allowedRoles) => {
  return (req, res, next) => {
    // Ensure user is authenticated
    if (!req.user) {
      return res.status(401).json({
        success: false,
        error: 'Authentication required'
      });
    }
    
    // Check if user has required role
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        error: 'Insufficient permissions'
      });
    }
    
    next();
  };
};

/**
 * API key authentication middleware for service-to-service communication
 * Uses a separate API key mechanism for internal services
 */
const apiKeyMiddleware = (req, res, next) => {
  const apiKey = req.headers['x-api-key'];
  const validApiKey = process.env.INTERNAL_API_KEY;
  
  if (!validApiKey) {
    console.error('WARNING: INTERNAL_API_KEY not configured');
    return res.status(500).json({
      success: false,
      error: 'API key authentication not configured'
    });
  }
  
  if (!apiKey || apiKey !== validApiKey) {
    return res.status(401).json({
      success: false,
      error: 'Invalid API key'
    });
  }
  
  // Mark request as authenticated via API key
  req.apiKeyAuth = true;
  next();
};

module.exports = {
  authMiddleware,
  optionalAuthMiddleware,
  requireRole,
  apiKeyMiddleware
};