const express = require('express');
const router = express.Router();
const authService = require('../services/authService');

/**
 * Authentication route for admin login
 * Replaces hardcoded password with JWT-based authentication
 */

// POST /api/auth-verify - Login endpoint
router.post('/auth-verify', async (req, res) => {
  try {
    const { code } = req.body;

    // Validate input
    if (!code) {
      return res.status(400).json({
        success: false,
        message: 'Verification code is required'
      });
    }

    // Authenticate using auth service
    const authResult = await authService.authenticateAdmin(code);
    
    return res.json({
      success: true,
      message: 'Verification successful',
      ...authResult
    });
  } catch (error) {
    console.error('Verification error:', error.message);
    
    if (error.message.includes('not configured')) {
      return res.status(500).json({
        success: false,
        message: 'Authentication system not properly configured'
      });
    }
    
    return res.status(401).json({
      success: false,
      message: 'Invalid verification code'
    });
  }
});

// POST /api/auth/refresh - Refresh token endpoint
router.post('/auth/refresh', async (req, res) => {
  try {
    const { refreshToken } = req.body;
    
    if (!refreshToken) {
      return res.status(400).json({
        success: false,
        message: 'Refresh token is required'
      });
    }
    
    const result = await authService.refreshAccessToken(refreshToken);
    return res.json(result);
  } catch (error) {
    console.error('Token refresh error:', error.message);
    return res.status(401).json({
      success: false,
      message: 'Invalid or expired refresh token'
    });
  }
});

module.exports = router;