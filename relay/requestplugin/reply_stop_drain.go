package requestplugin

import "github.com/gin-gonic/gin"

// replyStoppedKey marks a stream a reply check stopped. The stop cancels the
// request context while the client is still connected, so the fork's
// drain-on-disconnect must not keep reading the upstream for this request.
const replyStoppedKey = "request_plugin_reply_stopped"

// ReplyStopped reports whether a reply check stopped this request's stream.
func ReplyStopped(c *gin.Context) bool {
	return c != nil && c.GetBool(replyStoppedKey)
}
