package api

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"sync"
	"time"

	"github.com/fidi/lighter-market-maker/internal/config"
	"github.com/fidi/lighter-market-maker/pkg/types"
	"github.com/sirupsen/logrus"
	"github.com/sony/gobreaker"
	"golang.org/x/time/rate"
)

// Client handles HTTP requests to Python service
type Client struct {
	cfg            *config.PythonConfig
	logger         *logrus.Logger
	httpClient     *http.Client
	circuitBreaker *gobreaker.CircuitBreaker
	rateLimiter    *rate.Limiter
	
	// Performance
	requestPool    sync.Pool
}

// OrderRequest represents order creation request
type OrderRequest struct {
	Symbol     string  `json:"symbol"`
	Side       string  `json:"side"`
	Type       string  `json:"type"`
	Size       float64 `json:"size"`
	Price      float64 `json:"price,omitempty"`
	ReduceOnly bool    `json:"reduce_only,omitempty"`
}

// OrderResponse represents order creation response
type OrderResponse struct {
	Success bool              `json:"success"`
	Order   *types.Order      `json:"order,omitempty"`
	Error   string            `json:"error,omitempty"`
}

// BatchOrderRequest represents batch order request
type BatchOrderRequest struct {
	Orders []OrderRequest `json:"orders"`
}

// BatchOrderResponse represents batch order response
type BatchOrderResponse struct {
	Success bool           `json:"success"`
	Orders  []types.Order  `json:"orders,omitempty"`
	Failed  []FailedOrder  `json:"failed,omitempty"`
	Error   string         `json:"error,omitempty"`
}

// FailedOrder represents a failed order
type FailedOrder struct {
	Index  int    `json:"index"`
	Error  string `json:"error"`
}

// NewClient creates a new API client
func NewClient(cfg *config.PythonConfig, logger *logrus.Logger) *Client {
	// Configure circuit breaker
	cbSettings := gobreaker.Settings{
		Name:        "python-service",
		MaxRequests: cfg.CircuitBreaker.MaxRequests,
		Interval:    cfg.CircuitBreaker.Interval,
		Timeout:     cfg.CircuitBreaker.Timeout,
		ReadyToTrip: func(counts gobreaker.Counts) bool {
			failureRatio := float64(counts.TotalFailures) / float64(counts.Requests)
			return counts.Requests >= 3 && failureRatio >= cfg.CircuitBreaker.FailureRatio
		},
		OnStateChange: func(name string, from gobreaker.State, to gobreaker.State) {
			logger.WithFields(logrus.Fields{
				"name": name,
				"from": from.String(),
				"to":   to.String(),
			}).Info("Circuit breaker state changed")
		},
	}

	return &Client{
		cfg:    cfg,
		logger: logger,
		httpClient: &http.Client{
			Timeout: cfg.Timeout,
			Transport: &http.Transport{
				MaxIdleConns:        100,
				MaxIdleConnsPerHost: 10,
				IdleConnTimeout:     90 * time.Second,
			},
		},
		circuitBreaker: gobreaker.NewCircuitBreaker(cbSettings),
		rateLimiter:    rate.NewLimiter(rate.Limit(100), 10), // 100 req/s with burst of 10
		requestPool: sync.Pool{
			New: func() interface{} {
				return new(bytes.Buffer)
			},
		},
	}
}

// CreateOrder creates a single order
func (c *Client) CreateOrder(ctx context.Context, req OrderRequest) (*types.Order, error) {
	resp, err := c.doRequest(ctx, "POST", "/order", req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	var orderResp OrderResponse
	if err := json.NewDecoder(resp.Body).Decode(&orderResp); err != nil {
		return nil, fmt.Errorf("decode response: %w", err)
	}

	if !orderResp.Success {
		return nil, fmt.Errorf("order failed: %s", orderResp.Error)
	}

	return orderResp.Order, nil
}

// CreateLimitOrder creates a limit order
func (c *Client) CreateLimitOrder(ctx context.Context, symbol string, side string, size, price float64) (*types.Order, error) {
	req := OrderRequest{
		Symbol: symbol,
		Side:   side,
		Type:   "limit",
		Size:   size,
		Price:  price,
	}
	
	resp, err := c.doRequest(ctx, "POST", "/limit-order", req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	var orderResp OrderResponse
	if err := json.NewDecoder(resp.Body).Decode(&orderResp); err != nil {
		return nil, fmt.Errorf("decode response: %w", err)
	}

	if !orderResp.Success {
		return nil, fmt.Errorf("order failed: %s", orderResp.Error)
	}

	return orderResp.Order, nil
}

// CreateBatchOrders creates multiple orders in one request
func (c *Client) CreateBatchOrders(ctx context.Context, orders []OrderRequest) ([]types.Order, []FailedOrder, error) {
	req := BatchOrderRequest{Orders: orders}
	
	resp, err := c.doRequest(ctx, "POST", "/batch-orders", req)
	if err != nil {
		return nil, nil, err
	}
	defer resp.Body.Close()

	var batchResp BatchOrderResponse
	if err := json.NewDecoder(resp.Body).Decode(&batchResp); err != nil {
		return nil, nil, fmt.Errorf("decode response: %w", err)
	}

	if !batchResp.Success {
		return nil, nil, fmt.Errorf("batch order failed: %s", batchResp.Error)
	}

	return batchResp.Orders, batchResp.Failed, nil
}

// CancelOrder cancels an order
func (c *Client) CancelOrder(ctx context.Context, orderID string) error {
	req := map[string]string{"order_id": orderID}
	
	resp, err := c.doRequest(ctx, "POST", "/cancel-order", req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	var result map[string]interface{}
	if err := json.NewDecoder(resp.Body).Decode(&result); err != nil {
		return fmt.Errorf("decode response: %w", err)
	}

	if success, ok := result["success"].(bool); !ok || !success {
		if errMsg, ok := result["error"].(string); ok {
			return fmt.Errorf("cancel failed: %s", errMsg)
		}
		return fmt.Errorf("cancel failed")
	}

	return nil
}

// CancelAllOrders cancels all orders for a symbol
func (c *Client) CancelAllOrders(ctx context.Context, symbol string) error {
	req := map[string]string{"symbol": symbol}
	
	resp, err := c.doRequest(ctx, "POST", "/cancel-all-orders", req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	var result map[string]interface{}
	if err := json.NewDecoder(resp.Body).Decode(&result); err != nil {
		return fmt.Errorf("decode response: %w", err)
	}

	if success, ok := result["success"].(bool); !ok || !success {
		if errMsg, ok := result["error"].(string); ok {
			return fmt.Errorf("cancel all failed: %s", errMsg)
		}
		return fmt.Errorf("cancel all failed")
	}

	return nil
}

// GetPositions gets current positions
func (c *Client) GetPositions(ctx context.Context) ([]types.Position, error) {
	resp, err := c.doRequest(ctx, "GET", "/positions", nil)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	var result struct {
		Success   bool             `json:"success"`
		Positions []types.Position `json:"positions"`
		Error     string           `json:"error"`
	}

	if err := json.NewDecoder(resp.Body).Decode(&result); err != nil {
		return nil, fmt.Errorf("decode response: %w", err)
	}

	if !result.Success {
		return nil, fmt.Errorf("get positions failed: %s", result.Error)
	}

	return result.Positions, nil
}

// GetMarkets gets available markets
func (c *Client) GetMarkets(ctx context.Context) ([]map[string]interface{}, error) {
	resp, err := c.doRequest(ctx, "GET", "/markets", nil)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	var result struct {
		Success bool                     `json:"success"`
		Markets []map[string]interface{} `json:"markets"`
		Error   string                   `json:"error"`
	}

	if err := json.NewDecoder(resp.Body).Decode(&result); err != nil {
		return nil, fmt.Errorf("decode response: %w", err)
	}

	if !result.Success {
		return nil, fmt.Errorf("get markets failed: %s", result.Error)
	}

	return result.Markets, nil
}

// doRequest performs HTTP request with circuit breaker and rate limiting
func (c *Client) doRequest(ctx context.Context, method, path string, body interface{}) (*http.Response, error) {
	// Rate limiting
	if err := c.rateLimiter.Wait(ctx); err != nil {
		return nil, fmt.Errorf("rate limit: %w", err)
	}

	// Circuit breaker
	resp, err := c.circuitBreaker.Execute(func() (interface{}, error) {
		return c.executeRequest(ctx, method, path, body)
	})

	if err != nil {
		return nil, err
	}

	return resp.(*http.Response), nil
}

// executeRequest executes the actual HTTP request
func (c *Client) executeRequest(ctx context.Context, method, path string, body interface{}) (*http.Response, error) {
	url := c.cfg.BaseURL + path

	var bodyReader io.Reader
	if body != nil {
		buf := c.requestPool.Get().(*bytes.Buffer)
		defer func() {
			buf.Reset()
			c.requestPool.Put(buf)
		}()

		if err := json.NewEncoder(buf).Encode(body); err != nil {
			return nil, fmt.Errorf("encode body: %w", err)
		}
		bodyReader = bytes.NewReader(buf.Bytes())
	}

	req, err := http.NewRequestWithContext(ctx, method, url, bodyReader)
	if err != nil {
		return nil, fmt.Errorf("create request: %w", err)
	}

	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")

	// Retry logic
	var resp *http.Response
	for attempt := 0; attempt <= c.cfg.MaxRetries; attempt++ {
		if attempt > 0 {
			time.Sleep(c.cfg.RetryDelay * time.Duration(attempt))
		}

		resp, err = c.httpClient.Do(req)
		if err == nil && resp.StatusCode < 500 {
			break
		}

		if resp != nil {
			resp.Body.Close()
		}

		c.logger.WithFields(logrus.Fields{
			"attempt": attempt + 1,
			"method":  method,
			"path":    path,
			"error":   err,
		}).Warn("Request failed, retrying")
	}

	if err != nil {
		return nil, fmt.Errorf("request failed after %d attempts: %w", c.cfg.MaxRetries+1, err)
	}

	if resp.StatusCode >= 400 {
		body, _ := io.ReadAll(resp.Body)
		resp.Body.Close()
		return nil, fmt.Errorf("HTTP %d: %s", resp.StatusCode, string(body))
	}

	return resp, nil
}

// HealthCheck checks if Python service is available
func (c *Client) HealthCheck(ctx context.Context) error {
	resp, err := c.doRequest(ctx, "GET", "/health", nil)
	if err != nil {
		return err
	}
	resp.Body.Close()
	return nil
}