#!/bin/bash

# FHydroScan Backend Test Script

echo "🚀 Testing FHydroScan Backend API"
echo "=================================="
echo ""

# Check if Node.js is installed
if ! command -v node &> /dev/null; then
    echo "❌ Node.js is not installed!"
    echo "Please install from: https://nodejs.org/"
    exit 1
fi

echo "✅ Node.js version: $(node --version)"
echo "✅ npm version: $(npm --version)"
echo ""

# Check if .env exists
if [ ! -f .env ]; then
    echo "⚠️  .env file not found. Creating template..."
    cat > .env << EOF
DB_HOST=localhost
DB_USER=root
DB_PASSWORD=your_mysql_password_here
DB_NAME=fhydroscan_cloud
DB_PORT=3306
PORT=3000
NODE_ENV=development
EOF
    echo "📝 Created .env file"
    echo "⚠️  IMPORTANT: Edit .env and add your MySQL password!"
    echo ""
    read -p "Press Enter after you've updated the password in .env..."
fi

# Install dependencies
echo "📦 Installing dependencies..."
npm install

if [ $? -ne 0 ]; then
    echo "❌ Failed to install dependencies"
    exit 1
fi

echo ""
echo "✅ Dependencies installed"
echo ""
echo "🚀 Starting server..."
echo "   Press Ctrl+C to stop"
echo ""

# Start server
npm start

