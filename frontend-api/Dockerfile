FROM node:18-alpine

WORKDIR /app

# Install system dependencies
RUN apk add --no-cache curl

# Copy package files first for better caching
COPY package*.json ./
RUN npm ci --only=production

# Copy source code
COPY . .

# Create non-root user
RUN if ! getent group 1000 >/dev/null; then \
        addgroup -g 1000 frontend; \
    else \
        addgroup frontend; \
    fi && \
    adduser -D -s /bin/sh -G frontend frontend && \
    chown -R frontend:frontend /app

USER frontend

# Expose port
EXPOSE 3001

# Health check
HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
    CMD curl -f http://localhost:3001/health || exit 1

# Start the application
CMD ["node", "src/index.js"]