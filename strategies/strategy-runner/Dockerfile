FROM node:18-alpine

WORKDIR /app

# Install system dependencies
RUN apk add --no-cache curl netcat-openbsd

# Copy package files first for better caching
COPY package.json ./
# Install all dependencies including redis
RUN npm install

# Copy source code
COPY . .

# Make scripts executable
RUN chmod +x scripts/docker-entrypoint.sh

# Create non-root user
RUN if ! getent group 1000 >/dev/null; then \
        addgroup -g 1000 strategy; \
    else \
        addgroup strategy; \
    fi && \
    adduser -D -s /bin/sh -G strategy strategy && \
    chown -R strategy:strategy /app

USER strategy

# Expose port
EXPOSE 3000

# Health check
HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
    CMD curl -f http://localhost:3000/health || exit 1

# Start the application
ENTRYPOINT ["scripts/docker-entrypoint.sh"]