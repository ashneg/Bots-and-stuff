package distributor

import (
	"fmt"
	"math"

	"github.com/fidi/lighter-market-maker/pkg/types"
)

// Distributor creates order distributions
type Distributor struct {
	minOrderSize float64
	maxOrderSize float64
}

// NewDistributor creates a new distributor
func NewDistributor(minOrderSize, maxOrderSize float64) *Distributor {
	return &Distributor{
		minOrderSize: minOrderSize,
		maxOrderSize: maxOrderSize,
	}
}

// DistributeOrders creates order distribution based on type
func (d *Distributor) DistributeOrders(
	distType types.DistributionType,
	symbol string,
	strategyID string,
	lowerPrice float64,
	upperPrice float64,
	totalLiquidity float64,
	bins int,
) (*types.OrderDistribution, error) {
	
	if bins <= 0 {
		return nil, fmt.Errorf("bins must be positive")
	}
	
	if lowerPrice >= upperPrice {
		return nil, fmt.Errorf("lower price must be less than upper price")
	}
	
	if totalLiquidity <= 0 {
		return nil, fmt.Errorf("total liquidity must be positive")
	}
	
	switch distType {
	case types.Linear:
		return d.linearDistribution(symbol, strategyID, lowerPrice, upperPrice, totalLiquidity, bins)
	case types.Exponential:
		return d.exponentialDistribution(symbol, strategyID, lowerPrice, upperPrice, totalLiquidity, bins)
	case types.Gaussian:
		return d.gaussianDistribution(symbol, strategyID, lowerPrice, upperPrice, totalLiquidity, bins)
	default:
		return nil, fmt.Errorf("unknown distribution type: %s", distType)
	}
}

// linearDistribution creates linear order distribution
func (d *Distributor) linearDistribution(
	symbol string,
	strategyID string,
	lowerPrice float64,
	upperPrice float64,
	totalLiquidity float64,
	bins int,
) (*types.OrderDistribution, error) {
	
	priceStep := (upperPrice - lowerPrice) / float64(bins+1)
	liquidityPerBin := totalLiquidity / float64(bins)
	
	orders := make([]types.Order, 0, bins*2)
	
	// Create bid and ask orders
	for i := 1; i <= bins/2; i++ {
		// Bid orders
		bidPrice := lowerPrice + float64(i)*priceStep
		bidSize := d.adjustOrderSize(liquidityPerBin / bidPrice)
		
		if bidSize >= d.minOrderSize {
			orders = append(orders, types.Order{
				StrategyID: strategyID,
				Symbol:     symbol,
				Side:       types.Buy,
				Type:       types.Limit,
				Price:      roundPrice(bidPrice),
				Size:       roundSize(bidSize),
				Status:     "pending",
			})
		}
		
		// Ask orders
		askPrice := upperPrice - float64(i)*priceStep
		askSize := d.adjustOrderSize(liquidityPerBin / askPrice)
		
		if askSize >= d.minOrderSize {
			orders = append(orders, types.Order{
				StrategyID: strategyID,
				Symbol:     symbol,
				Side:       types.Sell,
				Type:       types.Limit,
				Price:      roundPrice(askPrice),
				Size:       roundSize(askSize),
				Status:     "pending",
			})
		}
	}
	
	return &types.OrderDistribution{
		Type:   types.Linear,
		Orders: orders,
	}, nil
}

// exponentialDistribution creates exponential order distribution
func (d *Distributor) exponentialDistribution(
	symbol string,
	strategyID string,
	lowerPrice float64,
	upperPrice float64,
	totalLiquidity float64,
	bins int,
) (*types.OrderDistribution, error) {
	
	midPrice := (upperPrice + lowerPrice) / 2
	orders := make([]types.Order, 0, bins*2)
	
	// Calculate exponential weights
	weights := make([]float64, bins/2)
	totalWeight := 0.0
	
	for i := 0; i < bins/2; i++ {
		// More liquidity closer to mid price
		weight := math.Exp(-float64(i) * 0.5)
		weights[i] = weight
		totalWeight += weight * 2 // For both bid and ask
	}
	
	// Distribute liquidity based on weights
	for i := 0; i < bins/2; i++ {
		liquidity := (weights[i] / totalWeight) * totalLiquidity
		
		// Bid orders
		bidDistance := (midPrice - lowerPrice) * float64(i+1) / float64(bins/2)
		bidPrice := midPrice - bidDistance
		bidSize := d.adjustOrderSize(liquidity / bidPrice)
		
		if bidSize >= d.minOrderSize {
			orders = append(orders, types.Order{
				StrategyID: strategyID,
				Symbol:     symbol,
				Side:       types.Buy,
				Type:       types.Limit,
				Price:      roundPrice(bidPrice),
				Size:       roundSize(bidSize),
				Status:     "pending",
			})
		}
		
		// Ask orders
		askDistance := (upperPrice - midPrice) * float64(i+1) / float64(bins/2)
		askPrice := midPrice + askDistance
		askSize := d.adjustOrderSize(liquidity / askPrice)
		
		if askSize >= d.minOrderSize {
			orders = append(orders, types.Order{
				StrategyID: strategyID,
				Symbol:     symbol,
				Side:       types.Sell,
				Type:       types.Limit,
				Price:      roundPrice(askPrice),
				Size:       roundSize(askSize),
				Status:     "pending",
			})
		}
	}
	
	return &types.OrderDistribution{
		Type:   types.Exponential,
		Orders: orders,
	}, nil
}

// gaussianDistribution creates gaussian (normal) order distribution
func (d *Distributor) gaussianDistribution(
	symbol string,
	strategyID string,
	lowerPrice float64,
	upperPrice float64,
	totalLiquidity float64,
	bins int,
) (*types.OrderDistribution, error) {
	
	midPrice := (upperPrice + lowerPrice) / 2
	sigma := (upperPrice - lowerPrice) / 6 // 3 standard deviations cover the range
	orders := make([]types.Order, 0, bins*2)
	
	// Calculate gaussian weights
	weights := make([]float64, bins)
	totalWeight := 0.0
	
	for i := 0; i < bins; i++ {
		// Price for this bin
		price := lowerPrice + (upperPrice-lowerPrice)*float64(i)/float64(bins-1)
		
		// Gaussian weight
		z := (price - midPrice) / sigma
		weight := math.Exp(-0.5 * z * z)
		weights[i] = weight
		totalWeight += weight
	}
	
	// Create orders based on weights
	for i := 0; i < bins; i++ {
		price := lowerPrice + (upperPrice-lowerPrice)*float64(i)/float64(bins-1)
		liquidity := (weights[i] / totalWeight) * totalLiquidity
		size := d.adjustOrderSize(liquidity / price)
		
		if size < d.minOrderSize {
			continue
		}
		
		// Determine side based on position relative to mid
		var side types.OrderSide
		if price < midPrice {
			side = types.Buy
		} else if price > midPrice {
			side = types.Sell
		} else {
			// Skip orders exactly at mid price
			continue
		}
		
		orders = append(orders, types.Order{
			StrategyID: strategyID,
			Symbol:     symbol,
			Side:       side,
			Type:       types.Limit,
			Price:      roundPrice(price),
			Size:       roundSize(size),
			Status:     "pending",
		})
	}
	
	return &types.OrderDistribution{
		Type:   types.Gaussian,
		Orders: orders,
	}, nil
}

// adjustOrderSize ensures order size is within bounds
func (d *Distributor) adjustOrderSize(size float64) float64 {
	if size < d.minOrderSize {
		return 0
	}
	if size > d.maxOrderSize {
		return d.maxOrderSize
	}
	return size
}

// roundPrice rounds price to appropriate decimal places
func roundPrice(price float64) float64 {
	// Round to 2 decimal places for most assets
	// This should be configurable per asset
	return math.Round(price*100) / 100
}

// roundSize rounds size to appropriate decimal places
func roundSize(size float64) float64 {
	// Round to 4 decimal places
	return math.Round(size*10000) / 10000
}

// OptimizeDistribution optimizes order distribution based on market conditions
func (d *Distributor) OptimizeDistribution(
	dist *types.OrderDistribution,
	spread float64,
	volatility float64,
) *types.OrderDistribution {
	
	// Adjust order spacing based on volatility
	if volatility > 0.02 { // High volatility
		// Widen the distribution
		for i := range dist.Orders {
			if dist.Orders[i].Side == types.Buy {
				dist.Orders[i].Price *= 0.98 // Move bids lower
			} else {
				dist.Orders[i].Price *= 1.02 // Move asks higher
			}
		}
	}
	
	// Adjust sizes based on spread
	if spread > 0.001 { // Wide spread
		// Increase sizes near the edges
		for i := range dist.Orders {
			dist.Orders[i].Size *= 1.1
		}
	}
	
	return dist
}