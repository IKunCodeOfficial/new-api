package model

// fork-only (ikun): response to the server compromise disclosed on 2026-12-16.
// API keys and password hashes that existed before CredentialCompromiseCutoff
// must be treated as exposed: such keys are refused, and accounts whose
// password was last set before the cutoff must change it before using the
// dashboard again.

import (
	"errors"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"

	"gorm.io/gorm"
)

// CredentialCompromiseCutoff is 2026-12-16 01:00:00 Beijing time (UTC+8).
const CredentialCompromiseCutoff int64 = 1797354000

var (
	// ErrTokenRetired reports an API key created before CredentialCompromiseCutoff.
	ErrTokenRetired = errors.New("token retired")
	// ErrAccessTokenRetired reports a scoped dashboard access token created
	// before CredentialCompromiseCutoff.
	ErrAccessTokenRetired = errors.New("access token retired")
)

// Retired reports whether the scoped access token was issued before the
// cutoff. Only its hash is stored, but the compromised server may have seen
// the plain text in transit, so it is refused like an API key.
func (token *UserAccessToken) Retired() bool {
	return token != nil && token.CreatedAt < CredentialCompromiseCutoff
}

// LegacyAccessTokenOwnerId returns the owner of a retired legacy access token,
// or 0. It is used only to answer in the owner's language.
func LegacyAccessTokenOwnerId(token string) int {
	if token == "" || strings.HasPrefix(token, AccessTokenPrefix) {
		return 0
	}
	var user User
	if err := DB.Select("id").Where("access_token = ?", token).Take(&user).Error; err != nil {
		return 0
	}
	return user.Id
}

// TokenKeyRetired reports whether the key's secret was created before the
// cutoff. A missing creation time is treated as old.
func TokenKeyRetired(token *Token) bool {
	return token != nil && token.CreatedTime < CredentialCompromiseCutoff
}

// PasswordChangeRequired reports whether the account's password may be one of
// the exposed hashes: the account existed before the cutoff and has not set a
// password since. Accounts without a password are marked as changed by
// MarkPasswordlessUsersPasswordChanged, so they are never restricted.
func (user *User) PasswordChangeRequired() bool {
	return user.CreatedAt < CredentialCompromiseCutoff && user.PasswordChangedAt < CredentialCompromiseCutoff
}

// MarkPasswordlessUsersPasswordChanged runs at startup after AutoMigrate. An
// account without a password has no hash that could have leaked; recording the
// cutoff as its change time keeps it out of the forced password change. It is
// idempotent, and a password set later stores its own time.
func MarkPasswordlessUsersPasswordChanged() error {
	return DB.Model(&User{}).
		Where("password = ? AND password_changed_at < ?", "", CredentialCompromiseCutoff).
		Update("password_changed_at", CredentialCompromiseCutoff).Error
}

// RegenerateUserTokenKeys replaces the secret of every API key the user owns,
// keeping each key's name, quota, group and limits. The new secrets count as
// created now. It returns the number of keys regenerated.
func RegenerateUserTokenKeys(userId int) (int, error) {
	if userId <= 0 {
		return 0, errors.New("invalid user id")
	}
	var tokens []Token
	err := DB.Transaction(func(tx *gorm.DB) error {
		// Row locks serialize concurrent regenerations of the same keys, so the
		// later one fences the secrets the earlier one issued.
		if err := lockForUpdate(tx).Select("id", commonKeyCol).Where("user_id = ?", userId).Order("id").Find(&tokens).Error; err != nil {
			return err
		}
		now := common.GetTimestamp()
		for _, token := range tokens {
			// Fence the old key first so no reader re-publishes it to Redis while
			// the transaction is open.
			if err := invalidateTokenCacheForMutation(token.Key); err != nil {
				common.SysLog(common.LogText("failed to invalidate token cache before key regeneration: %s", err.Error()))
			}
			key, err := common.GenerateKey()
			if err != nil {
				return err
			}
			if err := tx.Model(&Token{}).Where("id = ? AND user_id = ?", token.Id, userId).
				Updates(map[string]any{"key": key, "created_time": now}).Error; err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return 0, err
	}
	// The fence expires after a few seconds; drop the old hashes again in case
	// the transaction outlived it.
	if err := invalidateTokensCache(tokens); err != nil {
		common.SysLog(common.LogText("failed to invalidate token cache after key regeneration: %s", err.Error()))
	}
	return len(tokens), nil
}

// RetireLegacyAccessTokensAtCompromise moves the legacy dashboard access token
// deadline back to the cutoff. Legacy tokens are stored in plain text in
// users.access_token, so the leaked copies must stop working at once; scoped
// access tokens store only a hash and are unaffected. Idempotent; runs on the
// master node after EnsureLegacyAccessTokenRetireAt. Other nodes load the
// stored deadline when they start.
func RetireLegacyAccessTokensAtCompromise() error {
	var option Option
	if err := DB.Where(&Option{Key: legacyAccessTokenRetireAtKey}).First(&option).Error; err != nil {
		return err
	}
	retireAt, err := strconv.ParseInt(strings.TrimSpace(option.Value), 10, 64)
	if err == nil && retireAt > 0 && retireAt <= CredentialCompromiseCutoff {
		legacyAccessTokenRetireAt.Store(retireAt)
		return nil
	}
	if err := DB.Model(&Option{}).Where(&Option{Key: legacyAccessTokenRetireAtKey}).
		Update("value", strconv.FormatInt(CredentialCompromiseCutoff, 10)).Error; err != nil {
		return err
	}
	legacyAccessTokenRetireAt.Store(CredentialCompromiseCutoff)
	return nil
}
