package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/fidi/lighter-market-maker/internal/api"
	"github.com/fidi/lighter-market-maker/internal/config"
	"github.com/fidi/lighter-market-maker/internal/distributor"
	"github.com/fidi/lighter-market-maker/internal/orderbook"
	"github.com/fidi/lighter-market-maker/internal/redis"
	"github.com/fidi/lighter-market-maker/internal/websocket"
	"github.com/fidi/lighter-market-maker/pkg/types"
	"github.com/prometheus/client_golang/prometheus/promhttp"
	"github.com/sirupsen/logrus"
)

// Service represents the main market maker service
type Service struct {
	cfg          *config.Config
	logger       *logrus.Logger
	wsManager    *websocket.Manager
	apiClient    *api.Client
	redisProc    *redis.Processor
	orderBook    *orderbook.Manager
	distributor  *distributor.Distributor
	httpServer   *http.Server
}

func main() {
	// Load configuration
	cfg, err := config.Load()
	if err != nil {
		fmt.Fprintf(os.Stderr, "Failed to load config: %v\n", err)
		os.Exit(1)
	}

	// Setup logger
	logger := setupLogger(cfg.Monitoring.LogLevel, cfg.Monitoring.LogFormat)
	
	// Create service
	service, err := NewService(cfg, logger)
	if err != nil {
		logger.WithError(err).Fatal("Failed to create service")
	}

	// Setup signal handling
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	sigChan := make(chan os.Signal, 1)
	signal.Notify(sigChan, syscall.SIGINT, syscall.SIGTERM)

	// Start service
	if err := service.Start(ctx); err != nil {
		logger.WithError(err).Fatal("Failed to start service")
	}

	// Wait for shutdown signal
	select {
	case <-sigChan:
		logger.Info("Shutdown signal received")
	case <-ctx.Done():
		logger.Info("Context cancelled")
	}

	// Graceful shutdown
	shutdownCtx, shutdownCancel := context.WithTimeout(context.Background(), cfg.Server.ShutdownTimeout)
	defer shutdownCancel()

	if err := service.Shutdown(shutdownCtx); err != nil {
		logger.WithError(err).Error("Shutdown error")
	}

	logger.Info("Service stopped")
}

// NewService creates a new service instance
func NewService(cfg *config.Config, logger *logrus.Logger) (*Service, error) {
	// Create components
	wsManager := websocket.NewManager(&cfg.Lighter, logger)
	apiClient := api.NewClient(&cfg.Python, logger)
	
	redisProc, err := redis.NewProcessor(&cfg.Redis, logger)
	if err != nil {
		return nil, fmt.Errorf("create redis processor: %w", err)
	}
	
	orderBook := orderbook.NewManager(logger, cfg.Performance.OrderBookCacheSize)
	distributor := distributor.NewDistributor(0.001, 1000) // Min/max order sizes

	service := &Service{
		cfg:         cfg,
		logger:      logger,
		wsManager:   wsManager,
		apiClient:   apiClient,
		redisProc:   redisProc,
		orderBook:   orderBook,
		distributor: distributor,
	}

	// Setup WebSocket callbacks
	wsManager.SetCallbacks(
		service.handleOrderBook,
		service.handleTrade,
		service.handleError,
	)

	// Register Redis command handlers
	redisProc.RegisterHandler("UPDATE_RANGE", service.handleUpdateRange)
	redisProc.RegisterHandler("CANCEL_ALL", service.handleCancelAll)
	redisProc.RegisterHandler("GET_STATUS", service.handleGetStatus)

	// Setup HTTP server
	if cfg.Monitoring.MetricsEnabled {
		mux := http.NewServeMux()
		mux.Handle("/metrics", promhttp.Handler())
		mux.HandleFunc(cfg.Monitoring.HealthCheckPath, service.healthCheck)
		
		service.httpServer = &http.Server{
			Addr:         fmt.Sprintf(":%d", cfg.Monitoring.MetricsPort),
			Handler:      mux,
			ReadTimeout:  cfg.Server.ReadTimeout,
			WriteTimeout: cfg.Server.WriteTimeout,
		}
	}

	return service, nil
}

// Start starts the service
func (s *Service) Start(ctx context.Context) error {
	// Start Redis processor
	if err := s.redisProc.Start(ctx); err != nil {
		return fmt.Errorf("start redis processor: %w", err)
	}

	// Start WebSocket manager
	go func() {
		if err := s.wsManager.Start(ctx); err != nil {
			s.logger.WithError(err).Error("WebSocket manager error")
		}
	}()

	// Start HTTP server
	if s.httpServer != nil {
		go func() {
			s.logger.WithField("port", s.cfg.Monitoring.MetricsPort).Info("Starting metrics server")
			if err := s.httpServer.ListenAndServe(); err != nil && err != http.ErrServerClosed {
				s.logger.WithError(err).Error("HTTP server error")
			}
		}()
	}

	s.logger.Info("Service started")
	return nil
}

// Shutdown gracefully shuts down the service
func (s *Service) Shutdown(ctx context.Context) error {
	s.logger.Info("Shutting down service")

	// Shutdown HTTP server
	if s.httpServer != nil {
		if err := s.httpServer.Shutdown(ctx); err != nil {
			s.logger.WithError(err).Error("HTTP server shutdown error")
		}
	}

	// Shutdown components
	s.wsManager.Shutdown()
	s.orderBook.Shutdown()
	
	if err := s.redisProc.Shutdown(); err != nil {
		s.logger.WithError(err).Error("Redis processor shutdown error")
	}

	return nil
}

// handleOrderBook handles order book updates
func (s *Service) handleOrderBook(book *types.OrderBook) {
	s.orderBook.UpdateOrderBook(book)
	
	// Publish to Redis
	if err := s.redisProc.PublishMarketData(book.Symbol, book); err != nil {
		s.logger.WithError(err).Error("Failed to publish order book")
	}
}

// handleTrade handles trade updates
func (s *Service) handleTrade(trade *types.MarketData) {
	// Publish to Redis
	if err := s.redisProc.PublishMarketData(trade.Symbol, trade); err != nil {
		s.logger.WithError(err).Error("Failed to publish trade")
	}
}

// handleError handles WebSocket errors
func (s *Service) handleError(err error) {
	s.logger.WithError(err).Error("WebSocket error")
}

// handleUpdateRange handles UPDATE_RANGE command
func (s *Service) handleUpdateRange(ctx context.Context, cmd *types.Command) error {
	if cmd.Ranges == nil {
		return fmt.Errorf("missing ranges")
	}

	s.logger.WithFields(logrus.Fields{
		"strategyId": cmd.StrategyID,
		"symbol":     cmd.Symbol,
		"lower":      cmd.Ranges.Lower,
		"upper":      cmd.Ranges.Upper,
		"liquidity":  cmd.Liquidity,
		"bins":       cmd.Bins,
	}).Info("Updating market maker range")

	// Cancel existing orders
	s.orderBook.CancelStrategyOrders(cmd.StrategyID, cmd.Symbol)
	
	// Cancel on exchange
	if err := s.apiClient.CancelAllOrders(ctx, cmd.Symbol); err != nil {
		s.logger.WithError(err).Error("Failed to cancel existing orders")
		// Continue anyway
	}

	// Subscribe to market data if needed
	if err := s.wsManager.Subscribe(cmd.Symbol); err != nil {
		return fmt.Errorf("subscribe failed: %w", err)
	}

	// Get current market price (commented out for future use)
	// midPrice, err := s.orderBook.GetMidPrice(cmd.Symbol)
	// if err != nil {
	// 	return fmt.Errorf("get mid price: %w", err)
	// }

	// Create order distribution
	distribution, err := s.distributor.DistributeOrders(
		types.Exponential, // Default to exponential
		cmd.Symbol,
		cmd.StrategyID,
		cmd.Ranges.Lower,
		cmd.Ranges.Upper,
		cmd.Liquidity,
		cmd.Bins,
	)
	if err != nil {
		return fmt.Errorf("distribute orders: %w", err)
	}

	// Get spread for optimization
	_, spreadPercent, _ := s.orderBook.GetSpread(cmd.Symbol)
	
	// Optimize distribution based on market conditions
	distribution = s.distributor.OptimizeDistribution(distribution, spreadPercent, 0.01)

	// Place orders in batches
	batchSize := s.cfg.Performance.BatchSize
	for i := 0; i < len(distribution.Orders); i += batchSize {
		end := i + batchSize
		if end > len(distribution.Orders) {
			end = len(distribution.Orders)
		}

		batch := distribution.Orders[i:end]
		orderReqs := make([]api.OrderRequest, len(batch))
		
		for j, order := range batch {
			orderReqs[j] = api.OrderRequest{
				Symbol: order.Symbol,
				Side:   string(order.Side),
				Type:   string(order.Type),
				Size:   order.Size,
				Price:  order.Price,
			}
		}

		// Place batch orders
		placed, failed, err := s.apiClient.CreateBatchOrders(ctx, orderReqs)
		if err != nil {
			s.logger.WithError(err).Error("Failed to place batch orders")
			continue
		}

		// Track placed orders
		for _, order := range placed {
			s.orderBook.AddOrder(&order)
			s.redisProc.PublishOrderUpdate(cmd.StrategyID, &order)
		}

		// Log failed orders
		for _, fail := range failed {
			s.logger.WithFields(logrus.Fields{
				"index": fail.Index,
				"error": fail.Error,
			}).Warn("Order failed")
		}

		// Rate limiting between batches
		if i+batchSize < len(distribution.Orders) {
			time.Sleep(100 * time.Millisecond)
		}
	}

	s.logger.WithFields(logrus.Fields{
		"strategyId": cmd.StrategyID,
		"symbol":     cmd.Symbol,
		"orders":     len(distribution.Orders),
	}).Info("Market maker range updated")

	return nil
}

// handleCancelAll handles CANCEL_ALL command
func (s *Service) handleCancelAll(ctx context.Context, cmd *types.Command) error {
	s.logger.WithFields(logrus.Fields{
		"strategyId": cmd.StrategyID,
		"symbol":     cmd.Symbol,
	}).Info("Cancelling all orders")

	// Cancel in order book
	s.orderBook.CancelStrategyOrders(cmd.StrategyID, cmd.Symbol)
	
	// Cancel on exchange
	if err := s.apiClient.CancelAllOrders(ctx, cmd.Symbol); err != nil {
		return fmt.Errorf("cancel all orders: %w", err)
	}

	return nil
}

// handleGetStatus handles GET_STATUS command
func (s *Service) handleGetStatus(ctx context.Context, cmd *types.Command) error {
	// Get active orders
	orders := s.orderBook.GetActiveOrders(cmd.StrategyID, cmd.Symbol)
	
	// Get positions (commented out for future use)
	// positions, err := s.apiClient.GetPositions(ctx)
	// if err != nil {
	// 	s.logger.WithError(err).Error("Failed to get positions")
	// }

	// Get metrics
	metrics := s.orderBook.GetMetrics()
	metrics["active_orders"] = len(orders)
	metrics["ws_connected"] = s.wsManager.IsConnected()
	
	// Store in Redis
	statusKey := fmt.Sprintf("mm-status:%s:%s", cmd.StrategyID, cmd.Symbol)
	s.redisProc.SetState(ctx, statusKey, metrics, 5*time.Minute)

	return nil
}

// healthCheck handles health check requests
func (s *Service) healthCheck(w http.ResponseWriter, r *http.Request) {
	status := map[string]interface{}{
		"status":       "ok",
		"ws_connected": s.wsManager.IsConnected(),
		"timestamp":    time.Now().Unix(),
	}
	
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(status)
}

// setupLogger configures the logger
func setupLogger(level, format string) *logrus.Logger {
	logger := logrus.New()
	
	// Set level
	logLevel, err := logrus.ParseLevel(level)
	if err != nil {
		logLevel = logrus.InfoLevel
	}
	logger.SetLevel(logLevel)
	
	// Set format
	if format == "json" {
		logger.SetFormatter(&logrus.JSONFormatter{})
	} else {
		logger.SetFormatter(&logrus.TextFormatter{
			FullTimestamp: true,
		})
	}
	
	return logger
}