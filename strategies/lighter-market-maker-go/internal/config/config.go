package config

import (
	"fmt"
	"strings"
	"time"

	"github.com/spf13/viper"
)

// Config holds all configuration
type Config struct {
	Server      ServerConfig      `mapstructure:"server"`
	Lighter     LighterConfig     `mapstructure:"lighter"`
	Python      PythonConfig      `mapstructure:"python"`
	Redis       RedisConfig       `mapstructure:"redis"`
	Performance PerformanceConfig `mapstructure:"performance"`
	Monitoring  MonitoringConfig  `mapstructure:"monitoring"`
}

// ServerConfig holds server configuration
type ServerConfig struct {
	Port            int           `mapstructure:"port"`
	ReadTimeout     time.Duration `mapstructure:"read_timeout"`
	WriteTimeout    time.Duration `mapstructure:"write_timeout"`
	ShutdownTimeout time.Duration `mapstructure:"shutdown_timeout"`
}

// LighterConfig holds Lighter exchange configuration
type LighterConfig struct {
	WebSocketURL    string        `mapstructure:"websocket_url"`
	ReconnectDelay  time.Duration `mapstructure:"reconnect_delay"`
	PingInterval    time.Duration `mapstructure:"ping_interval"`
	MaxReconnects   int           `mapstructure:"max_reconnects"`
	MessageBufferSize int         `mapstructure:"message_buffer_size"`
}

// PythonConfig holds Python service configuration
type PythonConfig struct {
	BaseURL         string        `mapstructure:"base_url"`
	Timeout         time.Duration `mapstructure:"timeout"`
	MaxRetries      int           `mapstructure:"max_retries"`
	RetryDelay      time.Duration `mapstructure:"retry_delay"`
	CircuitBreaker  CBConfig      `mapstructure:"circuit_breaker"`
}

// CBConfig holds circuit breaker configuration
type CBConfig struct {
	MaxRequests     uint32        `mapstructure:"max_requests"`
	Interval        time.Duration `mapstructure:"interval"`
	Timeout         time.Duration `mapstructure:"timeout"`
	FailureRatio    float64       `mapstructure:"failure_ratio"`
}

// RedisConfig holds Redis configuration
type RedisConfig struct {
	URL             string        `mapstructure:"url"`
	MaxRetries      int           `mapstructure:"max_retries"`
	MinRetryBackoff time.Duration `mapstructure:"min_retry_backoff"`
	MaxRetryBackoff time.Duration `mapstructure:"max_retry_backoff"`
	DialTimeout     time.Duration `mapstructure:"dial_timeout"`
	ReadTimeout     time.Duration `mapstructure:"read_timeout"`
	WriteTimeout    time.Duration `mapstructure:"write_timeout"`
	PoolSize        int           `mapstructure:"pool_size"`
	MinIdleConns    int           `mapstructure:"min_idle_conns"`
	MaxIdleTime     time.Duration `mapstructure:"max_idle_time"`
}

// PerformanceConfig holds performance settings
type PerformanceConfig struct {
	OrderBookCacheSize   int           `mapstructure:"orderbook_cache_size"`
	OrderCacheTTL        time.Duration `mapstructure:"order_cache_ttl"`
	BatchSize            int           `mapstructure:"batch_size"`
	BatchTimeout         time.Duration `mapstructure:"batch_timeout"`
	MaxConcurrentOrders  int           `mapstructure:"max_concurrent_orders"`
	RateLimitPerSecond   int           `mapstructure:"rate_limit_per_second"`
	BufferPoolSize       int           `mapstructure:"buffer_pool_size"`
}

// MonitoringConfig holds monitoring settings
type MonitoringConfig struct {
	MetricsEnabled  bool          `mapstructure:"metrics_enabled"`
	MetricsPort     int           `mapstructure:"metrics_port"`
	LogLevel        string        `mapstructure:"log_level"`
	LogFormat       string        `mapstructure:"log_format"`
	HealthCheckPath string        `mapstructure:"health_check_path"`
	PProfEnabled    bool          `mapstructure:"pprof_enabled"`
}

// Load loads configuration from file and environment
func Load() (*Config, error) {
	viper.SetConfigName("config")
	viper.SetConfigType("yaml")
	viper.AddConfigPath(".")
	viper.AddConfigPath("./config")
	viper.AddConfigPath("/etc/lighter-mm/")

	// Set defaults
	setDefaults()

	// Bind environment variables
	viper.SetEnvPrefix("LMM")
	viper.AutomaticEnv()
	viper.SetEnvKeyReplacer(strings.NewReplacer(".", "_"))
	
	// Explicitly bind environment variables
	viper.BindEnv("redis.url", "LMM_REDIS_URL")
	viper.BindEnv("python.base_url", "LMM_PYTHON_BASE_URL")

	// Read config file
	if err := viper.ReadInConfig(); err != nil {
		if _, ok := err.(viper.ConfigFileNotFoundError); !ok {
			return nil, fmt.Errorf("failed to read config: %w", err)
		}
		// Config file not found; use defaults and env vars
	}

	var cfg Config
	if err := viper.Unmarshal(&cfg); err != nil {
		return nil, fmt.Errorf("failed to unmarshal config: %w", err)
	}

	return &cfg, nil
}

func setDefaults() {
	// Server defaults
	viper.SetDefault("server.port", 3004)
	viper.SetDefault("server.read_timeout", "30s")
	viper.SetDefault("server.write_timeout", "30s")
	viper.SetDefault("server.shutdown_timeout", "30s")

	// Lighter defaults
	viper.SetDefault("lighter.websocket_url", "wss://mainnet.zklighter.elliot.ai/stream")
	viper.SetDefault("lighter.reconnect_delay", "5s")
	viper.SetDefault("lighter.ping_interval", "30s")
	viper.SetDefault("lighter.max_reconnects", 10)
	viper.SetDefault("lighter.message_buffer_size", 1000)

	// Python service defaults
	viper.SetDefault("python.base_url", "http://localhost:3002")
	viper.SetDefault("python.timeout", "10s")
	viper.SetDefault("python.max_retries", 3)
	viper.SetDefault("python.retry_delay", "1s")
	viper.SetDefault("python.circuit_breaker.max_requests", 10)
	viper.SetDefault("python.circuit_breaker.interval", "60s")
	viper.SetDefault("python.circuit_breaker.timeout", "60s")
	viper.SetDefault("python.circuit_breaker.failure_ratio", 0.5)

	// Redis defaults
	viper.SetDefault("redis.url", "redis://localhost:6379")
	viper.SetDefault("redis.max_retries", 3)
	viper.SetDefault("redis.min_retry_backoff", "8ms")
	viper.SetDefault("redis.max_retry_backoff", "512ms")
	viper.SetDefault("redis.dial_timeout", "5s")
	viper.SetDefault("redis.read_timeout", "3s")
	viper.SetDefault("redis.write_timeout", "3s")
	viper.SetDefault("redis.pool_size", 10)
	viper.SetDefault("redis.min_idle_conns", 5)
	viper.SetDefault("redis.max_idle_time", "5m")

	// Performance defaults
	viper.SetDefault("performance.orderbook_cache_size", 1000)
	viper.SetDefault("performance.order_cache_ttl", "5m")
	viper.SetDefault("performance.batch_size", 10)
	viper.SetDefault("performance.batch_timeout", "100ms")
	viper.SetDefault("performance.max_concurrent_orders", 100)
	viper.SetDefault("performance.rate_limit_per_second", 100)
	viper.SetDefault("performance.buffer_pool_size", 1000)

	// Monitoring defaults
	viper.SetDefault("monitoring.metrics_enabled", true)
	viper.SetDefault("monitoring.metrics_port", 9090)
	viper.SetDefault("monitoring.log_level", "info")
	viper.SetDefault("monitoring.log_format", "json")
	viper.SetDefault("monitoring.health_check_path", "/health")
	viper.SetDefault("monitoring.pprof_enabled", false)
}