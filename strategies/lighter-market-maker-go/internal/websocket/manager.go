package websocket

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"sync"
	"sync/atomic"
	"time"

	"github.com/fidi/lighter-market-maker/internal/config"
	"github.com/fidi/lighter-market-maker/pkg/types"
	"github.com/gorilla/websocket"
	"github.com/sirupsen/logrus"
)

// Manager handles WebSocket connections to Lighter
type Manager struct {
	cfg              *config.LighterConfig
	logger           *logrus.Logger
	conn             *websocket.Conn
	mu               sync.RWMutex
	
	// Channels
	messageChan      chan []byte
	reconnectChan    chan struct{}
	shutdownChan     chan struct{}
	
	// Callbacks
	onOrderBook      func(*types.OrderBook)
	onTrade          func(*types.MarketData)
	onError          func(error)
	
	// State
	connected        atomic.Bool
	reconnectCount   int
	subscriptions    map[string]bool
	subMu            sync.RWMutex
	
	// Performance
	messagePool      sync.Pool
	lastPing         time.Time
}

// NewManager creates a new WebSocket manager
func NewManager(cfg *config.LighterConfig, logger *logrus.Logger) *Manager {
	return &Manager{
		cfg:           cfg,
		logger:        logger,
		messageChan:   make(chan []byte, cfg.MessageBufferSize),
		reconnectChan: make(chan struct{}, 1),
		shutdownChan:  make(chan struct{}),
		subscriptions: make(map[string]bool),
		messagePool: sync.Pool{
			New: func() interface{} {
				return make([]byte, 0, 4096)
			},
		},
	}
}

// SetCallbacks sets message callbacks
func (m *Manager) SetCallbacks(
	onOrderBook func(*types.OrderBook),
	onTrade func(*types.MarketData),
	onError func(error),
) {
	m.onOrderBook = onOrderBook
	m.onTrade = onTrade
	m.onError = onError
}

// Start starts the WebSocket manager
func (m *Manager) Start(ctx context.Context) error {
	if err := m.connect(); err != nil {
		return fmt.Errorf("initial connection failed: %w", err)
	}

	// Start goroutines
	go m.readLoop()
	go m.processLoop()
	go m.pingLoop()
	go m.reconnectLoop()

	<-ctx.Done()
	return m.Shutdown()
}

// Subscribe subscribes to market data
func (m *Manager) Subscribe(symbol string) error {
	m.subMu.Lock()
	m.subscriptions[symbol] = true
	m.subMu.Unlock()

	if !m.connected.Load() {
		return nil // Will subscribe on connect
	}

	return m.sendSubscribe(symbol)
}

// Unsubscribe unsubscribes from market data
func (m *Manager) Unsubscribe(symbol string) error {
	m.subMu.Lock()
	delete(m.subscriptions, symbol)
	m.subMu.Unlock()

	if !m.connected.Load() {
		return nil
	}

	return m.sendUnsubscribe(symbol)
}

// connect establishes WebSocket connection
func (m *Manager) connect() error {
	m.mu.Lock()
	defer m.mu.Unlock()

	if m.conn != nil {
		m.conn.Close()
	}

	dialer := websocket.Dialer{
		HandshakeTimeout: 10 * time.Second,
	}

	headers := http.Header{}
	headers.Add("User-Agent", "LighterMarketMaker/1.0")

	conn, _, err := dialer.Dial(m.cfg.WebSocketURL, headers)
	if err != nil {
		return fmt.Errorf("dial failed: %w", err)
	}

	m.conn = conn
	m.connected.Store(true)
	m.reconnectCount = 0
	m.lastPing = time.Now()

	// Resubscribe to all symbols
	m.subMu.RLock()
	symbols := make([]string, 0, len(m.subscriptions))
	for symbol := range m.subscriptions {
		symbols = append(symbols, symbol)
	}
	m.subMu.RUnlock()

	for _, symbol := range symbols {
		if err := m.sendSubscribe(symbol); err != nil {
			m.logger.WithError(err).WithField("symbol", symbol).Error("Failed to resubscribe")
		}
	}

	m.logger.Info("WebSocket connected")
	return nil
}

// readLoop reads messages from WebSocket
func (m *Manager) readLoop() {
	for {
		select {
		case <-m.shutdownChan:
			return
		default:
		}

		m.mu.RLock()
		conn := m.conn
		m.mu.RUnlock()

		if conn == nil {
			time.Sleep(100 * time.Millisecond)
			continue
		}

		messageType, message, err := conn.ReadMessage()
		if err != nil {
			m.connected.Store(false)
			m.logger.WithError(err).Error("Read error")
			
			select {
			case m.reconnectChan <- struct{}{}:
			default:
			}
			
			time.Sleep(time.Second)
			continue
		}

		if messageType == websocket.TextMessage || messageType == websocket.BinaryMessage {
			// Use pool for better memory management
			buf := m.messagePool.Get().([]byte)
			buf = append(buf[:0], message...)
			
			select {
			case m.messageChan <- buf:
			default:
				m.logger.Warn("Message channel full, dropping message")
				m.messagePool.Put(buf)
			}
		}
	}
}

// processLoop processes incoming messages
func (m *Manager) processLoop() {
	for {
		select {
		case <-m.shutdownChan:
			return
		case message := <-m.messageChan:
			m.processMessage(message)
			m.messagePool.Put(message)
		}
	}
}

// processMessage processes a single message
func (m *Manager) processMessage(message []byte) {
	var msg map[string]interface{}
	if err := json.Unmarshal(message, &msg); err != nil {
		m.logger.WithError(err).Error("Failed to parse message")
		return
	}

	// Handle different message types based on Lighter's format
	if channel, ok := msg["channel"].(string); ok {
		switch {
		case channel == "pong":
			// Handle pong
			m.lastPing = time.Now()
			
		case len(channel) > 11 && channel[:11] == "order_book:":
			// Order book update
			if orderBookData, ok := msg["order_book"].(map[string]interface{}); ok {
				m.handleOrderBook(orderBookData)
			}
			
		case len(channel) > 7 && channel[:7] == "trades:":
			// Trade update
			if trades, ok := msg["trades"].([]interface{}); ok {
				m.handleTrades(trades)
			}
		}
	}
}

// handleOrderBook processes order book update
func (m *Manager) handleOrderBook(data map[string]interface{}) {
	symbol, _ := data["symbol"].(string)
	if symbol == "" {
		return
	}

	orderBook := &types.OrderBook{
		Symbol:    symbol,
		Timestamp: time.Now(),
		Bids:      make([]types.PriceSize, 0),
		Asks:      make([]types.PriceSize, 0),
	}

	// Parse bids
	if bids, ok := data["bids"].([]interface{}); ok {
		for _, bid := range bids {
			if bidArr, ok := bid.([]interface{}); ok && len(bidArr) >= 2 {
				if price, ok := bidArr[0].(float64); ok {
					if size, ok := bidArr[1].(float64); ok {
						orderBook.Bids = append(orderBook.Bids, types.PriceSize{
							Price: price,
							Size:  size,
						})
					}
				}
			}
		}
	}

	// Parse asks
	if asks, ok := data["asks"].([]interface{}); ok {
		for _, ask := range asks {
			if askArr, ok := ask.([]interface{}); ok && len(askArr) >= 2 {
				if price, ok := askArr[0].(float64); ok {
					if size, ok := askArr[1].(float64); ok {
						orderBook.Asks = append(orderBook.Asks, types.PriceSize{
							Price: price,
							Size:  size,
						})
					}
				}
			}
		}
	}

	if m.onOrderBook != nil {
		m.onOrderBook(orderBook)
	}
}

// handleTrades processes trade updates
func (m *Manager) handleTrades(trades []interface{}) {
	for _, trade := range trades {
		if tradeData, ok := trade.(map[string]interface{}); ok {
			marketData := &types.MarketData{
				Type:      "trade",
				Symbol:    tradeData["symbol"].(string),
				Price:     tradeData["price"].(float64),
				Volume:    tradeData["size"].(float64),
				Timestamp: time.Now(),
			}
			
			if m.onTrade != nil {
				m.onTrade(marketData)
			}
		}
	}
}

// sendSubscribe sends subscribe message
func (m *Manager) sendSubscribe(symbol string) error {
	msg := map[string]interface{}{
		"type":    "subscribe",
		"channel": "order_book",
		"symbol":  symbol,
	}
	
	return m.sendJSON(msg)
}

// sendUnsubscribe sends unsubscribe message
func (m *Manager) sendUnsubscribe(symbol string) error {
	msg := map[string]interface{}{
		"type":    "unsubscribe",
		"channel": "order_book",
		"symbol":  symbol,
	}
	
	return m.sendJSON(msg)
}

// sendJSON sends JSON message
func (m *Manager) sendJSON(v interface{}) error {
	m.mu.RLock()
	conn := m.conn
	m.mu.RUnlock()

	if conn == nil {
		return fmt.Errorf("not connected")
	}

	return conn.WriteJSON(v)
}

// pingLoop sends periodic pings
func (m *Manager) pingLoop() {
	ticker := time.NewTicker(m.cfg.PingInterval)
	defer ticker.Stop()

	for {
		select {
		case <-m.shutdownChan:
			return
		case <-ticker.C:
			if m.connected.Load() {
				msg := map[string]string{"type": "ping"}
				if err := m.sendJSON(msg); err != nil {
					m.logger.WithError(err).Error("Ping failed")
				}
			}
		}
	}
}

// reconnectLoop handles reconnection
func (m *Manager) reconnectLoop() {
	for {
		select {
		case <-m.shutdownChan:
			return
		case <-m.reconnectChan:
			if m.connected.Load() {
				continue
			}

			m.reconnectCount++
			if m.reconnectCount > m.cfg.MaxReconnects {
				m.logger.Error("Max reconnect attempts reached")
				if m.onError != nil {
					m.onError(fmt.Errorf("max reconnect attempts reached"))
				}
				continue
			}

			delay := time.Duration(m.reconnectCount) * m.cfg.ReconnectDelay
			if delay > 30*time.Second {
				delay = 30 * time.Second
			}

			m.logger.WithField("attempt", m.reconnectCount).Info("Reconnecting...")
			time.Sleep(delay)

			if err := m.connect(); err != nil {
				m.logger.WithError(err).Error("Reconnect failed")
			}
		}
	}
}

// Shutdown gracefully shuts down the manager
func (m *Manager) Shutdown() error {
	close(m.shutdownChan)
	
	m.mu.Lock()
	if m.conn != nil {
		m.conn.Close()
	}
	m.mu.Unlock()

	m.connected.Store(false)
	return nil
}

// IsConnected returns connection status
func (m *Manager) IsConnected() bool {
	return m.connected.Load()
}