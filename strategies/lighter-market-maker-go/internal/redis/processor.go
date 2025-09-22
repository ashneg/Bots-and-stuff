package redis

import (
	"context"
	"encoding/json"
	"fmt"
	"sync"
	"time"

	"github.com/fidi/lighter-market-maker/internal/config"
	"github.com/fidi/lighter-market-maker/pkg/types"
	"github.com/redis/go-redis/v9"
	"github.com/sirupsen/logrus"
)

// CommandHandler handles specific command types
type CommandHandler func(context.Context, *types.Command) error

// Processor handles Redis pub/sub commands
type Processor struct {
	cfg           *config.RedisConfig
	logger        *logrus.Logger
	client        *redis.Client
	pubsub        *redis.PubSub
	
	// Command handlers
	handlers      map[string]CommandHandler
	handlersMu    sync.RWMutex
	
	// Channels
	shutdownChan  chan struct{}
	
	// Performance
	commandPool   sync.Pool
}

// NewProcessor creates a new Redis processor
func NewProcessor(cfg *config.RedisConfig, logger *logrus.Logger) (*Processor, error) {
	opt, err := redis.ParseURL(cfg.URL)
	if err != nil {
		return nil, fmt.Errorf("parse redis URL: %w", err)
	}

	// Apply configuration
	opt.MaxRetries = cfg.MaxRetries
	opt.MinRetryBackoff = cfg.MinRetryBackoff
	opt.MaxRetryBackoff = cfg.MaxRetryBackoff
	opt.DialTimeout = cfg.DialTimeout
	opt.ReadTimeout = cfg.ReadTimeout
	opt.WriteTimeout = cfg.WriteTimeout
	opt.PoolSize = cfg.PoolSize
	opt.MinIdleConns = cfg.MinIdleConns
	opt.ConnMaxIdleTime = cfg.MaxIdleTime

	client := redis.NewClient(opt)

	// Test connection
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	
	if err := client.Ping(ctx).Err(); err != nil {
		return nil, fmt.Errorf("redis ping failed: %w", err)
	}

	return &Processor{
		cfg:          cfg,
		logger:       logger,
		client:       client,
		handlers:     make(map[string]CommandHandler),
		shutdownChan: make(chan struct{}),
		commandPool: sync.Pool{
			New: func() interface{} {
				return new(types.Command)
			},
		},
	}, nil
}

// RegisterHandler registers a command handler
func (p *Processor) RegisterHandler(cmdType string, handler CommandHandler) {
	p.handlersMu.Lock()
	p.handlers[cmdType] = handler
	p.handlersMu.Unlock()
}

// Start starts the processor
func (p *Processor) Start(ctx context.Context) error {
	// Subscribe to command channel
	p.pubsub = p.client.Subscribe(ctx, "lighter-mm-commands")
	
	// Wait for subscription confirmation
	_, err := p.pubsub.Receive(ctx)
	if err != nil {
		return fmt.Errorf("subscription failed: %w", err)
	}

	// Start processing
	go p.processLoop()

	p.logger.Info("Redis processor started")
	return nil
}

// processLoop processes incoming commands
func (p *Processor) processLoop() {
	ch := p.pubsub.Channel()
	
	for {
		select {
		case <-p.shutdownChan:
			return
			
		case msg := <-ch:
			if msg == nil {
				continue
			}
			
			// Get command from pool
			cmd := p.commandPool.Get().(*types.Command)
			
			// Parse command
			if err := json.Unmarshal([]byte(msg.Payload), cmd); err != nil {
				p.logger.WithError(err).Error("Failed to parse command")
				p.commandPool.Put(cmd)
				continue
			}
			
			// Process command
			go p.processCommand(cmd)
		}
	}
}

// processCommand processes a single command
func (p *Processor) processCommand(cmd *types.Command) {
	defer p.commandPool.Put(cmd)
	
	startTime := time.Now()
	
	// Log command receipt
	p.logger.WithFields(logrus.Fields{
		"type":       cmd.Type,
		"strategyId": cmd.StrategyID,
		"symbol":     cmd.Symbol,
		"requestId":  cmd.RequestID,
	}).Debug("Processing command")
	
	// Get handler
	p.handlersMu.RLock()
	handler, exists := p.handlers[cmd.Type]
	p.handlersMu.RUnlock()
	
	if !exists {
		p.logger.WithField("type", cmd.Type).Warn("No handler for command type")
		p.sendResponse(cmd, false, "unknown command type", nil)
		return
	}
	
	// Execute handler with timeout
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	
	// Execute handler
	if err := handler(ctx, cmd); err != nil {
		p.logger.WithError(err).WithField("type", cmd.Type).Error("Command execution failed")
		p.sendResponse(cmd, false, err.Error(), nil)
		return
	}
	
	// Send success response
	duration := time.Since(startTime)
	p.sendResponse(cmd, true, "", map[string]interface{}{
		"duration_ms": duration.Milliseconds(),
	})
	
	// Log metrics
	p.logger.WithFields(logrus.Fields{
		"type":        cmd.Type,
		"duration_ms": duration.Milliseconds(),
		"success":     true,
	}).Info("Command processed")
}

// sendResponse sends command response
func (p *Processor) sendResponse(cmd *types.Command, success bool, error string, data map[string]interface{}) {
	response := map[string]interface{}{
		"requestId":  cmd.RequestID,
		"strategyId": cmd.StrategyID,
		"type":       cmd.Type,
		"success":    success,
		"timestamp":  time.Now().Unix(),
	}
	
	if error != "" {
		response["error"] = error
	}
	
	if data != nil {
		response["data"] = data
	}
	
	// Publish response
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	
	responseData, err := json.Marshal(response)
	if err != nil {
		p.logger.WithError(err).Error("Failed to marshal response")
		return
	}
	
	channel := fmt.Sprintf("lighter-mm-responses:%s", cmd.StrategyID)
	if err := p.client.Publish(ctx, channel, responseData).Err(); err != nil {
		p.logger.WithError(err).Error("Failed to publish response")
	}
}

// PublishMarketData publishes market data
func (p *Processor) PublishMarketData(symbol string, data interface{}) error {
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	
	jsonData, err := json.Marshal(data)
	if err != nil {
		return fmt.Errorf("marshal data: %w", err)
	}
	
	channel := fmt.Sprintf("market-data:%s", symbol)
	return p.client.Publish(ctx, channel, jsonData).Err()
}

// PublishOrderUpdate publishes order update
func (p *Processor) PublishOrderUpdate(strategyID string, order *types.Order) error {
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	
	update := map[string]interface{}{
		"type":       "order_update",
		"strategyId": strategyID,
		"order":      order,
		"timestamp":  time.Now().Unix(),
	}
	
	jsonData, err := json.Marshal(update)
	if err != nil {
		return fmt.Errorf("marshal update: %w", err)
	}
	
	channel := fmt.Sprintf("order-updates:%s", strategyID)
	return p.client.Publish(ctx, channel, jsonData).Err()
}

// PublishMetrics publishes performance metrics
func (p *Processor) PublishMetrics(metrics map[string]interface{}) error {
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	
	metrics["timestamp"] = time.Now().Unix()
	
	jsonData, err := json.Marshal(metrics)
	if err != nil {
		return fmt.Errorf("marshal metrics: %w", err)
	}
	
	return p.client.Publish(ctx, "lighter-mm-metrics", jsonData).Err()
}

// GetState gets state from Redis
func (p *Processor) GetState(ctx context.Context, key string) (string, error) {
	return p.client.Get(ctx, key).Result()
}

// SetState sets state in Redis
func (p *Processor) SetState(ctx context.Context, key string, value interface{}, expiration time.Duration) error {
	data, err := json.Marshal(value)
	if err != nil {
		return fmt.Errorf("marshal value: %w", err)
	}
	
	return p.client.Set(ctx, key, data, expiration).Err()
}

// Shutdown gracefully shuts down the processor
func (p *Processor) Shutdown() error {
	close(p.shutdownChan)
	
	if p.pubsub != nil {
		if err := p.pubsub.Close(); err != nil {
			p.logger.WithError(err).Error("Failed to close pubsub")
		}
	}
	
	if err := p.client.Close(); err != nil {
		return fmt.Errorf("close redis client: %w", err)
	}
	
	return nil
}