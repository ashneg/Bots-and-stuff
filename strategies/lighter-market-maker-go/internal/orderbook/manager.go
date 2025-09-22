package orderbook

import (
	"fmt"
	"sync"
	"sync/atomic"
	"time"

	"github.com/emirpasic/gods/trees/redblacktree"
	"github.com/fidi/lighter-market-maker/pkg/types"
	"github.com/sirupsen/logrus"
)

// Manager manages order books and active orders
type Manager struct {
	logger          *logrus.Logger
	
	// Order books by symbol
	books           map[string]*OrderBook
	booksMu         sync.RWMutex
	
	// Active orders by ID
	activeOrders    map[string]*types.Order
	ordersMu        sync.RWMutex
	
	// Strategy orders by strategy ID and symbol
	strategyOrders  map[string]map[string][]*types.Order
	strategyMu      sync.RWMutex
	
	// Metrics
	orderCount      atomic.Int64
	updateCount     atomic.Int64
	
	// Cache settings
	maxBookDepth    int
	pruneInterval   time.Duration
	shutdownChan    chan struct{}
}

// OrderBook represents a single order book
type OrderBook struct {
	Symbol       string
	Bids         *redblacktree.Tree // Price -> Size (descending)
	Asks         *redblacktree.Tree // Price -> Size (ascending)
	LastUpdate   time.Time
	UpdateCount  int64
	mu           sync.RWMutex
}

// NewManager creates a new order book manager
func NewManager(logger *logrus.Logger, maxBookDepth int) *Manager {
	m := &Manager{
		logger:         logger,
		books:          make(map[string]*OrderBook),
		activeOrders:   make(map[string]*types.Order),
		strategyOrders: make(map[string]map[string][]*types.Order),
		maxBookDepth:   maxBookDepth,
		pruneInterval:  30 * time.Second,
		shutdownChan:   make(chan struct{}),
	}
	
	// Start maintenance routine
	go m.maintenanceLoop()
	
	return m
}

// UpdateOrderBook updates an order book
func (m *Manager) UpdateOrderBook(update *types.OrderBook) {
	m.booksMu.Lock()
	book, exists := m.books[update.Symbol]
	if !exists {
		book = &OrderBook{
			Symbol: update.Symbol,
			Bids:   redblacktree.NewWith(descendingComparator),
			Asks:   redblacktree.NewWith(ascendingComparator),
		}
		m.books[update.Symbol] = book
	}
	m.booksMu.Unlock()
	
	book.mu.Lock()
	defer book.mu.Unlock()
	
	// Clear existing data
	book.Bids.Clear()
	book.Asks.Clear()
	
	// Update bids
	for i, bid := range update.Bids {
		if i >= m.maxBookDepth {
			break
		}
		book.Bids.Put(bid.Price, bid.Size)
	}
	
	// Update asks
	for i, ask := range update.Asks {
		if i >= m.maxBookDepth {
			break
		}
		book.Asks.Put(ask.Price, ask.Size)
	}
	
	book.LastUpdate = update.Timestamp
	book.UpdateCount++
	m.updateCount.Add(1)
}

// GetOrderBook gets current order book
func (m *Manager) GetOrderBook(symbol string) (*types.OrderBook, error) {
	m.booksMu.RLock()
	book, exists := m.books[symbol]
	m.booksMu.RUnlock()
	
	if !exists {
		return nil, fmt.Errorf("order book not found: %s", symbol)
	}
	
	book.mu.RLock()
	defer book.mu.RUnlock()
	
	result := &types.OrderBook{
		Symbol:    symbol,
		Timestamp: book.LastUpdate,
		Bids:      make([]types.PriceSize, 0, book.Bids.Size()),
		Asks:      make([]types.PriceSize, 0, book.Asks.Size()),
	}
	
	// Convert bids
	bidIt := book.Bids.Iterator()
	for bidIt.Next() {
		price := bidIt.Key().(float64)
		size := bidIt.Value().(float64)
		result.Bids = append(result.Bids, types.PriceSize{
			Price: price,
			Size:  size,
		})
	}
	
	// Convert asks
	askIt := book.Asks.Iterator()
	for askIt.Next() {
		price := askIt.Key().(float64)
		size := askIt.Value().(float64)
		result.Asks = append(result.Asks, types.PriceSize{
			Price: price,
			Size:  size,
		})
	}
	
	return result, nil
}

// GetBestBidAsk gets best bid and ask prices
func (m *Manager) GetBestBidAsk(symbol string) (bid, ask float64, err error) {
	m.booksMu.RLock()
	book, exists := m.books[symbol]
	m.booksMu.RUnlock()
	
	if !exists {
		return 0, 0, fmt.Errorf("order book not found: %s", symbol)
	}
	
	book.mu.RLock()
	defer book.mu.RUnlock()
	
	// Get best bid
	if book.Bids.Size() > 0 {
		bid = book.Bids.Left().Key.(float64)
	}
	
	// Get best ask
	if book.Asks.Size() > 0 {
		ask = book.Asks.Left().Key.(float64)
	}
	
	if bid == 0 || ask == 0 {
		return 0, 0, fmt.Errorf("incomplete order book")
	}
	
	return bid, ask, nil
}

// GetMidPrice gets mid price
func (m *Manager) GetMidPrice(symbol string) (float64, error) {
	bid, ask, err := m.GetBestBidAsk(symbol)
	if err != nil {
		return 0, err
	}
	
	return (bid + ask) / 2, nil
}

// GetSpread gets bid-ask spread
func (m *Manager) GetSpread(symbol string) (float64, float64, error) {
	bid, ask, err := m.GetBestBidAsk(symbol)
	if err != nil {
		return 0, 0, err
	}
	
	spread := ask - bid
	spreadPercent := (spread / ask) * 100
	
	return spread, spreadPercent, nil
}

// AddOrder adds an active order
func (m *Manager) AddOrder(order *types.Order) {
	m.ordersMu.Lock()
	m.activeOrders[order.ID] = order
	m.ordersMu.Unlock()
	
	m.strategyMu.Lock()
	if _, exists := m.strategyOrders[order.StrategyID]; !exists {
		m.strategyOrders[order.StrategyID] = make(map[string][]*types.Order)
	}
	m.strategyOrders[order.StrategyID][order.Symbol] = append(
		m.strategyOrders[order.StrategyID][order.Symbol], order,
	)
	m.strategyMu.Unlock()
	
	m.orderCount.Add(1)
}

// UpdateOrder updates an order
func (m *Manager) UpdateOrder(orderID string, status string) error {
	m.ordersMu.Lock()
	order, exists := m.activeOrders[orderID]
	if !exists {
		m.ordersMu.Unlock()
		return fmt.Errorf("order not found: %s", orderID)
	}
	
	order.Status = status
	order.UpdatedAt = time.Now()
	
	// Remove if filled or cancelled
	if status == "filled" || status == "cancelled" {
		delete(m.activeOrders, orderID)
		m.orderCount.Add(-1)
	}
	m.ordersMu.Unlock()
	
	// Update strategy orders
	if status == "filled" || status == "cancelled" {
		m.removeStrategyOrder(order.StrategyID, order.Symbol, orderID)
	}
	
	return nil
}

// removeStrategyOrder removes order from strategy tracking
func (m *Manager) removeStrategyOrder(strategyID, symbol, orderID string) {
	m.strategyMu.Lock()
	defer m.strategyMu.Unlock()
	
	if symbols, exists := m.strategyOrders[strategyID]; exists {
		if orders, exists := symbols[symbol]; exists {
			filtered := make([]*types.Order, 0, len(orders))
			for _, order := range orders {
				if order.ID != orderID {
					filtered = append(filtered, order)
				}
			}
			symbols[symbol] = filtered
		}
	}
}

// GetActiveOrders gets active orders for a strategy
func (m *Manager) GetActiveOrders(strategyID, symbol string) []*types.Order {
	m.strategyMu.RLock()
	defer m.strategyMu.RUnlock()
	
	if symbols, exists := m.strategyOrders[strategyID]; exists {
		if orders, exists := symbols[symbol]; exists {
			// Return copy to avoid race conditions
			result := make([]*types.Order, len(orders))
			copy(result, orders)
			return result
		}
	}
	
	return nil
}

// CancelStrategyOrders marks all orders for a strategy as cancelled
func (m *Manager) CancelStrategyOrders(strategyID, symbol string) {
	orders := m.GetActiveOrders(strategyID, symbol)
	for _, order := range orders {
		m.UpdateOrder(order.ID, "cancelled")
	}
}

// GetMetrics returns manager metrics
func (m *Manager) GetMetrics() map[string]interface{} {
	m.booksMu.RLock()
	bookCount := len(m.books)
	m.booksMu.RUnlock()
	
	return map[string]interface{}{
		"order_books":    bookCount,
		"active_orders":  m.orderCount.Load(),
		"total_updates":  m.updateCount.Load(),
	}
}

// maintenanceLoop performs periodic maintenance
func (m *Manager) maintenanceLoop() {
	ticker := time.NewTicker(m.pruneInterval)
	defer ticker.Stop()
	
	for {
		select {
		case <-m.shutdownChan:
			return
		case <-ticker.C:
			m.pruneStaleData()
		}
	}
}

// pruneStaleData removes stale data
func (m *Manager) pruneStaleData() {
	staleThreshold := time.Now().Add(-5 * time.Minute)
	
	m.booksMu.Lock()
	for symbol, book := range m.books {
		book.mu.RLock()
		if book.LastUpdate.Before(staleThreshold) {
			delete(m.books, symbol)
			m.logger.WithField("symbol", symbol).Debug("Pruned stale order book")
		}
		book.mu.RUnlock()
	}
	m.booksMu.Unlock()
}

// Shutdown shuts down the manager
func (m *Manager) Shutdown() {
	close(m.shutdownChan)
}

// Comparators for red-black trees
func ascendingComparator(a, b interface{}) int {
	aFloat := a.(float64)
	bFloat := b.(float64)
	if aFloat < bFloat {
		return -1
	} else if aFloat > bFloat {
		return 1
	}
	return 0
}

func descendingComparator(a, b interface{}) int {
	return -ascendingComparator(a, b)
}