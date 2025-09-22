.PHONY: build run test bench clean docker-build docker-run

# Build the application
build:
	go build -o bin/lighter-mm cmd/server/main.go

# Run the application
run:
	go run cmd/server/main.go

# Run tests
test:
	go test -v ./...

# Run benchmarks
bench:
	go test -bench=. -benchmem ./...

# Clean build artifacts
clean:
	rm -rf bin/

# Build Docker image
docker-build:
	docker build -t lighter-market-maker-go .

# Run Docker container
docker-run:
	docker run -p 3004:3004 -p 9090:9090 lighter-market-maker-go

# Download dependencies
deps:
	go mod download

# Tidy dependencies
tidy:
	go mod tidy

# Run linters
lint:
	golangci-lint run

# Format code
fmt:
	go fmt ./...

# Generate mocks
mocks:
	go generate ./...