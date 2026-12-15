package common

import (
	"context"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/go-redis/redis/v8"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func useVerificationMiniRedis(t *testing.T) *miniredis.Miniredis {
	t.Helper()

	previousRedisEnabled := RedisEnabled
	previousRedisClient := RDB
	redisServer := miniredis.RunT(t)
	redisClient := redis.NewClient(&redis.Options{Addr: redisServer.Addr()})
	require.NoError(t, redisClient.Ping(context.Background()).Err())

	RedisEnabled = true
	RDB = redisClient
	t.Cleanup(func() {
		_ = redisClient.Close()
		RedisEnabled = previousRedisEnabled
		RDB = previousRedisClient
	})

	return redisServer
}

func clearVerificationMemoryStore() {
	verificationMutex.Lock()
	defer verificationMutex.Unlock()
	verificationMap = make(map[string]verificationValue)
}

func TestVerificationCodeSharedAcrossNodesViaRedis(t *testing.T) {
	useVerificationMiniRedis(t)
	clearVerificationMemoryStore()
	t.Cleanup(clearVerificationMemoryStore)

	RegisterVerificationCodeWithKey("user@example.com", "123456", EmailVerificationPurpose)

	// Simulate the verify request landing on a different node: the local
	// in-memory store is empty and only Redis holds the code.
	clearVerificationMemoryStore()

	assert.True(t, VerifyCodeWithKey("user@example.com", "123456", EmailVerificationPurpose))
	assert.False(t, VerifyCodeWithKey("user@example.com", "654321", EmailVerificationPurpose))
	assert.False(t, VerifyCodeWithKey("user@example.com", "123456", PasswordResetPurpose))
	assert.False(t, VerifyCodeWithKey("other@example.com", "123456", EmailVerificationPurpose))
}

func TestVerificationCodeExpiresInRedis(t *testing.T) {
	redisServer := useVerificationMiniRedis(t)
	clearVerificationMemoryStore()
	t.Cleanup(clearVerificationMemoryStore)

	RegisterVerificationCodeWithKey("user@example.com", "123456", EmailVerificationPurpose)

	redisKey := redisVerificationKey("user@example.com", EmailVerificationPurpose)
	require.True(t, redisServer.Exists(redisKey))
	require.Greater(t, redisServer.TTL(redisKey), time.Duration(0))

	redisServer.FastForward(time.Duration(VerificationValidMinutes)*time.Minute + time.Second)

	assert.False(t, VerifyCodeWithKey("user@example.com", "123456", EmailVerificationPurpose))
}

func TestDeleteKeyRemovesCodeFromRedis(t *testing.T) {
	useVerificationMiniRedis(t)
	clearVerificationMemoryStore()
	t.Cleanup(clearVerificationMemoryStore)

	RegisterVerificationCodeWithKey("user@example.com", "123456", PasswordResetPurpose)
	DeleteKey("user@example.com", PasswordResetPurpose)

	assert.False(t, VerifyCodeWithKey("user@example.com", "123456", PasswordResetPurpose))
}

func TestVerificationFallsBackToMemoryWhenRedisUnavailable(t *testing.T) {
	redisServer := useVerificationMiniRedis(t)
	clearVerificationMemoryStore()
	t.Cleanup(clearVerificationMemoryStore)

	// Simulate a Redis outage: register and verify must still work on a
	// single node through the in-memory fallback.
	redisServer.Close()

	RegisterVerificationCodeWithKey("user@example.com", "123456", EmailVerificationPurpose)

	assert.True(t, VerifyCodeWithKey("user@example.com", "123456", EmailVerificationPurpose))
	assert.False(t, VerifyCodeWithKey("user@example.com", "999999", EmailVerificationPurpose))
}

// A password reset link is consumed on whichever node handles it; with Redis
// enabled the code lives only in Redis, so consumption must use Redis.
func TestConsumeCodeUsesRedisOnceAcrossNodes(t *testing.T) {
	redisServer := useVerificationMiniRedis(t)
	clearVerificationMemoryStore()
	t.Cleanup(clearVerificationMemoryStore)

	RegisterVerificationCodeWithKey("user@example.com", "reset-token", PasswordResetPurpose)
	clearVerificationMemoryStore()

	assert.False(t, ConsumeCodeWithKey("user@example.com", "wrong-token", PasswordResetPurpose))
	assert.True(t, redisServer.Exists(redisVerificationKey("user@example.com", PasswordResetPurpose)), "a wrong token must not burn the code")
	assert.True(t, ConsumeCodeWithKey("user@example.com", "reset-token", PasswordResetPurpose))
	assert.False(t, ConsumeCodeWithKey("user@example.com", "reset-token", PasswordResetPurpose), "the code is single use")
	assert.False(t, redisServer.Exists(redisVerificationKey("user@example.com", PasswordResetPurpose)))
}

// Codes stored in memory while Redis was unavailable stay usable once.
func TestConsumeCodeFallsBackToMemory(t *testing.T) {
	useVerificationMiniRedis(t)
	clearVerificationMemoryStore()
	t.Cleanup(clearVerificationMemoryStore)
	verificationMutex.Lock()
	verificationMap[PasswordResetPurpose+"user@example.com"] = verificationValue{code: "memory-token", time: time.Now()}
	verificationMutex.Unlock()

	assert.True(t, ConsumeCodeWithKey("user@example.com", "memory-token", PasswordResetPurpose))
	assert.False(t, ConsumeCodeWithKey("user@example.com", "memory-token", PasswordResetPurpose))
}
