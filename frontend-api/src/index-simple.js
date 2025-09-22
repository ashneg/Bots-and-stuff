const express = require('express');
const cors = require('cors');

const app = express();
const PORT = process.env.PORT || 3001;

// Enable CORS for all origins during development
app.use(cors());
app.use(express.json());

// Direct auth-verify endpoint
app.post('/api/auth-verify', (req, res) => {
  console.log('Received verification request:', req.body);
  
  const { code } = req.body;
  
  if (!code) {
    return res.status(400).json({
      success: false,
      message: 'Verification code is required'
    });
  }
  
  if (code === '23091') {
    return res.json({
      success: true,
      message: 'Verification successful',
      token: 'simple-token',
      expiresIn: '24h'
    });
  } else {
    return res.status(401).json({
      success: false,
      message: 'Invalid verification code'
    });
  }
});

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'OK', timestamp: new Date().toISOString() });
});

// Start server
app.listen(PORT, () => {
  console.log(`Frontend API server running on port ${PORT}`);
  console.log(`Verification endpoint: http://localhost:${PORT}/api/auth-verify`);
});