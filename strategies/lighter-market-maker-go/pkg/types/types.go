package types

import (
	"time"
)

// OrderSide represents buy or sell
type OrderSide string

const (
	Buy  OrderSide = "buy"
	Sell OrderSide = "sell"
)

// OrderType represents the order type
type OrderType string

const (
	Market OrderType = "market"
	Limit  OrderType = "limit"
)

// Order represents a trading order
type Order struct {
	ID         string    `json:"id"`
	StrategyID string    `json:"strategyId"`
	Symbol     string    `json:"symbol"`
	Side       OrderSide `json:"side"`
	Type       OrderType `json:"type"`
	Price      float64   `json:"price"`
	Size       float64   `json:"size"`
	Status     string    `json:"status"`
	CreatedAt  time.Time `json:"createdAt"`
	UpdatedAt  time.Time `json:"updatedAt"`
}

// OrderBook represents market depth
type OrderBook struct {
	Symbol    string      `json:"symbol"`
	Bids      []PriceSize `json:"bids"`
	Asks      []PriceSize `json:"asks"`
	Timestamp time.Time   `json:"timestamp"`
}

// PriceSize represents a price level
type PriceSize struct {
	Price float64 `json:"price"`
	Size  float64 `json:"size"`
}

// MarketData represents market update
type MarketData struct {
	Type      string    `json:"type"`
	Symbol    string    `json:"symbol"`
	Price     float64   `json:"price"`
	Volume    float64   `json:"volume"`
	Timestamp time.Time `json:"timestamp"`
}

// Command represents a Redis command
type Command struct {
	Type       string                 `json:"type"`
	StrategyID string                 `json:"strategyId"`
	Symbol     string                 `json:"symbol"`
	Ranges     *RangeParams           `json:"ranges,omitempty"`
	Liquidity  float64                `json:"liquidity,omitempty"`
	Bins       int                    `json:"bins,omitempty"`
	Timestamp  time.Time              `json:"timestamp"`
	RequestID  string                 `json:"requestId"`
	Data       map[string]interface{} `json:"data,omitempty"`
}

// RangeParams represents price range
type RangeParams struct {
	Lower float64 `json:"lower"`
	Upper float64 `json:"upper"`
}

// Position represents current position
type Position struct {
	Symbol    string    `json:"symbol"`
	Side      string    `json:"side"`
	Size      float64   `json:"size"`
	AvgPrice  float64   `json:"avgPrice"`
	UnrealPnL float64   `json:"unrealPnl"`
	UpdatedAt time.Time `json:"updatedAt"`
}

// DistributionType represents order distribution strategy
type DistributionType string

const (
	Linear      DistributionType = "linear"
	Exponential DistributionType = "exponential"
	Gaussian    DistributionType = "gaussian"
)

// OrderDistribution represents distributed orders
type OrderDistribution struct {
	Type   DistributionType `json:"type"`
	Orders []Order          `json:"orders"`
}