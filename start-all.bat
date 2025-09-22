@echo off
REM Fidi Finance - Start All Services Script (Windows)
REM This script starts all Docker services and the frontend

setlocal enabledelayedexpansion

echo.
echo Starting Fidi Finance Services...
echo.

REM Check prerequisites
echo Checking prerequisites...

where docker >nul 2>nul
if %errorlevel% neq 0 (
    echo Docker is not installed. Please install Docker first.
    pause
    exit /b 1
)

where docker-compose >nul 2>nul
if %errorlevel% neq 0 (
    echo Docker Compose is not installed. Please install Docker Compose first.
    pause
    exit /b 1
)

where node >nul 2>nul
if %errorlevel% neq 0 (
    echo Node.js is not installed. Please install Node.js >= 18.0.0 first.
    pause
    exit /b 1
)

where npm >nul 2>nul
if %errorlevel% neq 0 (
    echo npm is not installed. Please install npm first.
    pause
    exit /b 1
)

echo All prerequisites satisfied
echo.

REM Step 1: Start Docker services
echo Starting Docker services...

if exist "docker-compose.dev.yml" (
    echo Using development configuration
    docker-compose -f docker-compose.yml -f docker-compose.dev.yml up -d
) else (
    echo Using production configuration
    docker-compose up -d
)

if %errorlevel% neq 0 (
    echo Failed to start Docker services
    pause
    exit /b 1
)

echo Docker services started
echo.

REM Step 2: Wait for backend services
echo Waiting for backend services...

:wait_strategy_runner
echo Checking Strategy Runner...
curl -s http://localhost:3000/health >nul 2>nul
if %errorlevel% neq 0 (
    timeout /t 2 /nobreak >nul
    goto wait_strategy_runner
)
echo Strategy Runner is ready!

:wait_frontend_api
echo Checking Frontend API...
curl -s http://localhost:3001/health >nul 2>nul
if %errorlevel% neq 0 (
    timeout /t 2 /nobreak >nul
    goto wait_frontend_api
)
echo Frontend API is ready!

echo.

REM Step 3: Install frontend dependencies if needed
echo Checking frontend dependencies...

if exist "frontend\package.json" (
    if not exist "frontend\node_modules" (
        echo Installing frontend dependencies...
        cd frontend
        npm install
        cd ..
        echo Frontend dependencies installed
    ) else (
        echo Frontend dependencies already installed
    )
) else (
    echo Warning: No frontend directory found, skipping frontend setup
)

echo.

REM Step 4: Start frontend development server (if exists)
if exist "frontend\package.json" (
    echo Starting frontend development server...
    
    cd frontend
    
    REM Check if we have a dev script
    npm run 2>nul | findstr "dev" >nul
    if %errorlevel% equ 0 (
        echo Starting frontend in development mode...
        start /b npm run dev
    ) else (
        npm run 2>nul | findstr "start" >nul
        if %errorlevel% equ 0 (
            echo Starting frontend...
            start /b npm run start
        ) else (
            echo Warning: No dev or start script found in frontend package.json
        )
    )
    
    cd ..
    
    REM Wait a bit for frontend to start
    timeout /t 5 /nobreak >nul
    
    echo Frontend started
) else (
    echo Warning: No frontend found, skipping frontend startup
)

echo.

REM Step 5: Display status and URLs
echo All services started successfully!
echo.
echo Service Status:
echo   • Strategy Runner API: http://localhost:3000
echo   • Frontend API:        http://localhost:3001
echo   • Lighter Service:     http://localhost:8000 (if configured)
echo   • MEXC Service:        http://localhost:8001 (if configured)

if exist "frontend\package.json" (
    echo   • Frontend App:        http://localhost:5173 or http://localhost:3000
)

echo.
echo Quick Health Checks:

REM Test strategy runner
curl -s http://localhost:3000/health >nul 2>nul
if %errorlevel% equ 0 (
    echo   • Strategy Runner:     Healthy
) else (
    echo   • Strategy Runner:     Not responding
)

REM Test frontend API
curl -s http://localhost:3001/health >nul 2>nul
if %errorlevel% equ 0 (
    echo   • Frontend API:        Healthy
) else (
    echo   • Frontend API:        Not responding
)

echo.
echo Useful Commands:
echo   • View logs:           docker-compose logs -f
echo   • Stop all services:   docker-compose down
echo   • Restart services:    docker-compose restart
echo   • View running containers: docker-compose ps

echo.
echo Test Strategy Creation:
echo curl -X POST http://localhost:3001/api/strategies ^
echo   -H "Content-Type: application/json" ^
echo   -d "{\"strategyType\": \"delta-neutral\", \"name\": \"Test Strategy\", \"originalAsset\": \"SOL\", \"originalAmount\": 2.0, \"pair\": \"SOL/USDC\", \"targetQuoteAsset\": \"USDC\", \"lighterInstrument\": \"SOL-PERP\", \"rangePercent\": 5}"

echo.
echo Fidi Finance is ready to go!
echo.
echo Press any key to stop all services or close this window to keep them running...
pause >nul

echo.
echo Stopping services...
docker-compose down

echo All services stopped
pause