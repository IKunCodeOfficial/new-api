package middleware

// fork-only (ikun): response to the server compromise disclosed on 2026-12-16;
// see model/credential_compromise.go.

import (
	"errors"
	"net/http"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/types"

	"github.com/gin-gonic/gin"
)

const (
	apiKeyRetiredErrorCode           types.ErrorCode = "api_key_retired"
	PasswordChangeRequiredCode                       = "AUTH_PASSWORD_CHANGE_REQUIRED"
	PasswordChangeRequiredMessage                    = "For your account security, change your password before continuing"
	PasswordChangeRequiredContextKey                 = "password_change_required"
)

// passwordChangeRoutes are the only dashboard routes an account that must
// change its password may call: reading itself, the security verification the
// change requires, and the change itself (UpdateSelf refuses other edits).
var passwordChangeRoutes = map[string]bool{
	"GET /api/user/self":                   true,
	"PUT /api/user/self":                   true,
	"GET /api/verify/methods":              true,
	"POST /api/verify":                     true,
	"POST /api/user/passkey/verify/begin":  true,
	"POST /api/user/passkey/verify/finish": true,
}

// enforcePasswordChange aborts the request when the user must change their
// password and the route is not part of the change flow. The flag comes from
// the authenticated user snapshot, so it costs no extra lookup.
func enforcePasswordChange(c *gin.Context, user *model.UserBase) bool {
	if !user.PasswordChangeRequired {
		return true
	}
	c.Set(PasswordChangeRequiredContextKey, true)
	if passwordChangeRoutes[c.Request.Method+" "+c.FullPath()] {
		return true
	}
	abortWithWebMessage(c, http.StatusForbidden, PasswordChangeRequiredCode, common.NewMessage(PasswordChangeRequiredMessage))
	return false
}

// writeRetiredAccessTokenError refuses an access token issued before the
// cutoff. Access tokens are used by scripts rather than the web console, so
// the notice is translated here, in the owner's saved language when known.
func writeRetiredAccessTokenError(c *gin.Context, code string) {
	ownerId := 0
	if lookup := requestAccessTokenLookup(c); lookup != nil && lookup.user != nil {
		ownerId = lookup.user.Id
	} else if raw, ok := authorizationToken(c.GetHeader("Authorization")); ok {
		ownerId = model.LegacyAccessTokenOwnerId(raw)
	}
	lang := ""
	if ownerId > 0 {
		lang = model.GetUserLanguage(ownerId)
	}
	if lang == "" {
		lang = i18n.StatedLang(c)
	}
	setAccessTokenAuditParam(c, "failure_reason", "retired")
	common.ApiErrorStatus(c, http.StatusUnauthorized, errors.New(i18n.Translate(lang, i18n.MsgAccessTokenRetired)), gin.H{"code": code})
	c.Abort()
}
