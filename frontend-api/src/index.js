const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
require('dotenv').config();

const { authMiddleware, optionalAuthMiddleware } = require('./middleware/authMiddleware');

const app = express();
const PORT = process.env.PORT || 3001;

// Middleware
app.use(helmet());
app.use(cors({
  origin: ['http://localhost:5173', 'http://localhost:5174', 'http://localhost:8080', 'http://localhost:8081', 'http://localhost:8082'], // Vite default ports + actual frontend ports
  credentials: true
}));
app.use(express.json());

// Routes
// Auth routes (no authentication needed)
app.use('/api', require('./routes/verify'));

// Protected routes (require authentication)
app.use('/api', authMiddleware, require('./routes/range-calculator')); // Load range-calculator BEFORE strategies
app.use('/api', authMiddleware, require('./routes/strategies')); // This has a catch-all proxy at the end

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'OK', timestamp: new Date().toISOString() });
});

// Start server
app.listen(PORT, () => {
  console.log(`Frontend API server running on port ${PORT}`);
});

module.exports = app;