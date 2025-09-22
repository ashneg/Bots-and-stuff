#!/bin/sh

echo "🚀 Starting Strategy Runner initialization..."

# Wait for PostgreSQL to be ready
echo "⏳ Waiting for PostgreSQL..."
until nc -z postgres 5432; do
  echo "PostgreSQL is unavailable - sleeping"
  sleep 1
done

echo "✅ PostgreSQL is ready"

# Skip database initialization for now as it's causing import issues
echo "⏭️  Skipping database initialization (will be done by main app)"

# Start the application
echo "🎯 Starting Strategy Runner service..."
exec node src/index.js