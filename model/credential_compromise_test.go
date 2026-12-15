package model

import (
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// fork-only (ikun): every way of setting a password lifts the forced change,
// and nothing else does.
func TestPasswordChangeRequirementFollowsPasswordWrites(t *testing.T) {
	setupUserUpdateTestState(t)
	beforeCutoff := CredentialCompromiseCutoff - 24*60*60
	createLeakedUser := func(t *testing.T, username string) User {
		t.Helper()
		hash, err := common.HashAccountPassword("old-password-1")
		require.NoError(t, err)
		user := User{Username: username, Password: hash, Status: common.UserStatusEnabled, Role: common.RoleCommonUser, Group: "default", AuthVersion: 1, AffCode: "aff-" + username, Email: username + "@example.com"}
		require.NoError(t, DB.Create(&user).Error)
		require.NoError(t, DB.Model(&User{}).Where("id = ?", user.Id).Updates(map[string]any{"created_at": beforeCutoff, "password_changed_at": 0}).Error)
		require.NoError(t, MarkPasswordlessUsersPasswordChanged())
		cached, err := GetUserCache(user.Id)
		require.NoError(t, err)
		require.True(t, cached.PasswordChangeRequired)
		return user
	}
	assertRequired := func(t *testing.T, userId int, want bool) {
		t.Helper()
		cached, err := GetUserCache(userId)
		require.NoError(t, err)
		assert.Equal(t, want, cached.PasswordChangeRequired)
		self, err := GetSelfUserById(userId)
		require.NoError(t, err)
		assert.Equal(t, want, self.PasswordChangeRequired())
	}

	t.Run("profile edit without a password keeps the requirement", func(t *testing.T) {
		user := createLeakedUser(t, "leaked-profile")
		require.NoError(t, (&User{Id: user.Id, DisplayName: "renamed"}).Update(false))
		assertRequired(t, user.Id, true)
	})
	t.Run("self-service change", func(t *testing.T) {
		user := createLeakedUser(t, "leaked-self")
		now := time.Now().Unix()
		session := newTestUserSession("leaked-self-session", user.Id, now)
		require.NoError(t, DB.Create(session).Error)
		identity := AuthSessionIdentity{UserID: user.Id, SessionID: session.SID, UserAuthVersion: 1, SessionVersion: 1}
		require.NoError(t, ChangeUserPassword(identity, &User{Password: "new-password-1", OriginalPassword: "old-password-1"}, false))
		assertRequired(t, user.Id, false)
	})
	t.Run("email reset", func(t *testing.T) {
		user := createLeakedUser(t, "leaked-reset")
		require.NoError(t, ResetUserPasswordByEmail(user.Email, "new-password-1"))
		assertRequired(t, user.Id, false)
	})
	t.Run("administrator edit", func(t *testing.T) {
		user := createLeakedUser(t, "leaked-admin")
		require.NoError(t, (&User{Id: user.Id, Username: user.Username, Group: user.Group, Password: "new-password-1"}).Edit(true))
		assertRequired(t, user.Id, false)
	})
	t.Run("startup backfill marks only accounts without a password", func(t *testing.T) {
		passwordless := User{Username: "leaked-passwordless", Status: common.UserStatusEnabled, Group: "default", AuthVersion: 1, AffCode: "aff-leaked-passwordless", GitHubId: "leaked-passwordless"}
		require.NoError(t, DB.Create(&passwordless).Error)
		require.NoError(t, DB.Model(&User{}).Where("id = ?", passwordless.Id).Update("created_at", beforeCutoff).Error)
		withPassword := createLeakedUser(t, "leaked-with-password")
		require.NoError(t, MarkPasswordlessUsersPasswordChanged())
		require.NoError(t, MarkPasswordlessUsersPasswordChanged(), "the startup step runs on every start")
		assertRequired(t, passwordless.Id, false)
		assertRequired(t, withPassword.Id, true)
	})
	t.Run("new account", func(t *testing.T) {
		user := User{Username: "fresh-account", Password: "new-password-1", Email: "fresh-account@example.com"}
		require.NoError(t, user.Insert(0))
		assertRequired(t, user.Id, false)
	})
}

// fork-only (ikun): regeneration replaces only the caller's keys, keeps their
// settings, and the old secrets stop resolving.
func TestRegenerateUserTokenKeys(t *testing.T) {
	setupUserUpdateTestState(t)
	empty := ""
	owned := []*Token{
		{UserId: 7101, Name: "first", Key: "regenerate-old-key-1", Status: common.TokenStatusEnabled, CreatedTime: 1, ExpiredTime: -1, RemainQuota: 42, Group: "default", ModelLimitsEnabled: true, ModelLimits: "gpt-4o", AllowIps: &empty},
		{UserId: 7101, Name: "second", Key: "regenerate-old-key-2", Status: common.TokenStatusDisabled, CreatedTime: 1, ExpiredTime: 99, UnlimitedQuota: true, AllowIps: &empty},
	}
	foreign := &Token{UserId: 7102, Name: "foreign", Key: "regenerate-foreign-key", Status: common.TokenStatusEnabled, CreatedTime: 1, ExpiredTime: -1, AllowIps: &empty}
	for _, token := range append(owned, foreign) {
		require.NoError(t, DB.Create(token).Error)
	}

	count, err := RegenerateUserTokenKeys(7101)
	require.NoError(t, err)
	assert.Equal(t, 2, count)

	for _, before := range owned {
		after, err := GetTokenById(before.Id)
		require.NoError(t, err)
		assert.NotEqual(t, before.Key, after.Key)
		assert.Len(t, after.Key, 48)
		assert.False(t, TokenKeyRetired(after))
		assert.Equal(t, before.Name, after.Name)
		assert.Equal(t, before.Status, after.Status)
		assert.Equal(t, before.ExpiredTime, after.ExpiredTime)
		assert.Equal(t, before.RemainQuota, after.RemainQuota)
		assert.Equal(t, before.UnlimitedQuota, after.UnlimitedQuota)
		assert.Equal(t, before.ModelLimits, after.ModelLimits)
		_, err = GetTokenByKey(before.Key, true)
		assert.Error(t, err, "old secret must not resolve")
	}
	unchanged, err := GetTokenById(foreign.Id)
	require.NoError(t, err)
	assert.Equal(t, foreign.Key, unchanged.Key)
	assert.True(t, TokenKeyRetired(unchanged))

	count, err = RegenerateUserTokenKeys(7103)
	require.NoError(t, err)
	assert.Zero(t, count)
}
