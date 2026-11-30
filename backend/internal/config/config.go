package config

import (
	"fmt"
	"os"
	"strconv"
	"strings"
)

type Config struct {
	Host            string
	Port            int
	MaxPeersPerRoom int
	ReadLimit       int64
	AllowedOrigins  []string
}

func Load() (Config, error) {
	cfg := Config{
		Host:            envString("HOST", "0.0.0.0"),
		Port:            envInt("PORT", 8787),
		MaxPeersPerRoom: envInt("MAX_PEERS_PER_ROOM", 2),
		ReadLimit:       int64(envInt("WS_READ_LIMIT_BYTES", 1<<20)),
		AllowedOrigins:  envList("ALLOWED_ORIGINS"),
	}
	if cfg.Port < 1 || cfg.Port > 65535 {
		return Config{}, fmt.Errorf("PORT must be between 1 and 65535")
	}
	if cfg.MaxPeersPerRoom < 2 {
		return Config{}, fmt.Errorf("MAX_PEERS_PER_ROOM must be at least 2")
	}
	if cfg.ReadLimit < 1024 {
		return Config{}, fmt.Errorf("WS_READ_LIMIT_BYTES must be at least 1024")
	}
	return cfg, nil
}

func (c Config) Address() string { return fmt.Sprintf("%s:%d", c.Host, c.Port) }

func envString(key, fallback string) string {
	if value := strings.TrimSpace(os.Getenv(key)); value != "" {
		return value
	}
	return fallback
}

func envInt(key string, fallback int) int {
	value := strings.TrimSpace(os.Getenv(key))
	if value == "" {
		return fallback
	}
	parsed, err := strconv.Atoi(value)
	if err != nil {
		return fallback
	}
	return parsed
}

func envList(key string) []string {
	parts := strings.Split(os.Getenv(key), ",")
	result := make([]string, 0, len(parts))
	for _, part := range parts {
		if value := strings.TrimSpace(part); value != "" {
			result = append(result, value)
		}
	}
	return result
}
