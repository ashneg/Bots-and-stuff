# Authentication Setup Guide

## Overview

This guide explains the JWT authentication system implemented for the FIDI Vaults platform, covering both backend and frontend implementations.

## Security Improvements Implemented

### 1. JWT Authentication
- Replaced hardcoded password verification with JWT-based authentication
- Added access tokens (24h expiry) and refresh tokens (7d expiry)
- Implemented automatic token refresh mechanism

### 2. Environment Variables
- Removed all hardcoded credentials from source code
- Created comprehensive `.env.example` file with all required variables
- Updated Docker Compose to use environment variables

### 3. Protected API Endpoints
- Added authentication middleware to all sensitive API endpoints
- Implemented role-based access control support
- Added API key authentication for service-to-service communication

## Backend Setup

### Required Environment Variables

```bash
# JWT Configuration
JWT_SECRET=your_jwt_secret_key_change_this_in_production
JWT_EXPIRES_IN=24h
JWT_REFRESH_SECRET=your_refresh_secret_key_change_this_in_production
JWT_REFRESH_EXPIRES_IN=7d

# Admin Authentication
ADMIN_PASSWORD=your_admin_password_here

# Internal API Key
INTERNAL_API_KEY=your_internal_api_key_here

# Database
POSTGRES_PASSWORD=your_secure_database_password_here

# MEXC Exchange (if using)
MEXC_TOKEN=your_mexc_token_here
```

### Authentication Flow

1. **Login**: POST to `/api/auth-verify` with password
   ```json
   {
     "code": "your_admin_password"
   }
   ```

2. **Response**: Returns JWT tokens
   ```json
   {
     "success": true,
     "accessToken": "eyJhbGc...",
     "refreshToken": "eyJhbGc...",
     "expiresIn": "24h",
     "tokenType": "Bearer"
   }
   ```

3. **Authenticated Requests**: Include token in Authorization header
   ```
   Authorization: Bearer eyJhbGc...
   ```

4. **Token Refresh**: POST to `/api/auth/refresh`
   ```json
   {
     "refreshToken": "eyJhbGc..."
   }
   ```

### Middleware Usage

```javascript
// Protected routes require authentication
app.use('/api', authMiddleware, require('./routes/protected'));

// Optional authentication (user info if authenticated)
app.use('/api/public', optionalAuthMiddleware, require('./routes/public'));

// Service-to-service authentication
app.use('/internal', apiKeyMiddleware, require('./routes/internal'));
```

## Frontend Setup

### Auth Context

The `AuthContext` provides authentication state and methods throughout the app:

```typescript
const { 
  isAuthenticated,
  accessToken,
  login,
  logout,
  getAuthHeaders 
} = useAuth();
```

### Protected Routes

All app routes are protected by the `ProtectedRoute` component:

```typescript
<ProtectedRoute>
  <AppPage />
</ProtectedRoute>
```

### API Calls with Authentication

Use the authenticated API wrapper:

```typescript
import { useAuthenticatedApi } from '@/services/authenticatedApi';

const { strategyAPI } = useAuthenticatedApi();
const strategies = await strategyAPI.list();
```

Or include auth headers manually:

```typescript
const { getAuthHeaders } = useAuth();

const response = await fetch('/api/endpoint', {
  headers: {
    ...getAuthHeaders(),
    'Content-Type': 'application/json'
  }
});
```

## Testing the Authentication

1. **Start the services**:
   ```bash
   docker-compose up -d
   ```

2. **Test login**:
   ```bash
   curl -X POST http://localhost:3001/api/auth-verify \
     -H "Content-Type: application/json" \
     -d '{"code": "your_admin_password"}'
   ```

3. **Test authenticated endpoint**:
   ```bash
   curl http://localhost:3001/api/strategies \
     -H "Authorization: Bearer YOUR_ACCESS_TOKEN"
   ```

## Security Best Practices

1. **Never commit `.env` files** - Only commit `.env.example`
2. **Use strong secrets** - Generate random strings for JWT secrets
3. **Rotate tokens regularly** - Update tokens periodically
4. **Use HTTPS in production** - Ensure all traffic is encrypted
5. **Monitor failed attempts** - Log and monitor authentication failures
6. **Implement rate limiting** - Prevent brute force attacks

## Troubleshooting

### "Authentication system not properly configured"
- Ensure `ADMIN_PASSWORD` environment variable is set
- Check that all required JWT environment variables are configured

### "Invalid authentication token"
- Token may be expired - try refreshing with refresh token
- Ensure token is included in Authorization header correctly

### "Token refresh failed"
- Refresh token may be expired - user needs to login again
- Check refresh token is valid and not modified

## Migration from Old System

If you're migrating from the old hardcoded password system:

1. Set `ADMIN_PASSWORD` to your desired password
2. Update frontend to use new auth context instead of localStorage checks
3. Clear browser localStorage to remove old authentication data
4. Test login flow with new JWT system

## Additional Security Considerations

Consider implementing these additional security measures:

1. **Two-Factor Authentication (2FA)**
2. **IP Whitelisting** for admin access
3. **Audit Logging** for all authentication events
4. **Session Management** with logout on all devices
5. **Password Policies** for stronger passwords