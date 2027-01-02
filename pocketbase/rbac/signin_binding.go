package rbac

import (
	"crypto/subtle"
	"encoding/json"
	"log/slog"
	"net/http"
	"regexp"
	"slices"
	"strings"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/hook"
	"github.com/pocketbase/pocketbase/tools/security"
	"github.com/pocketbase/pocketbase/tools/subscriptions"
)

// Sign-in browser binding.
//
// Staff sign in with PocketBase's popup OAuth2 flow: the dashboard tab opens a
// realtime connection, subscribes it to @oauth2, and sends the popup to the
// identity provider with that connection's id as `state`. When the popup comes
// back to /api/oauth2-redirect, PocketBase pushes the code down the connection
// named by `state`. PocketBase's only check that this is the right connection
// is that both came from the same IP address.
//
// This binds the two ends to one browser. Subscribing to @oauth2 sets a
// random, HttpOnly cookie and stores the same value on the realtime client;
// the redirect is let through to PocketBase only when it carries that cookie.
// A client that subscribes from anywhere other than the browser now waiting
// for the popup keeps its cookie to itself, so a redirect from that browser
// cannot be delivered to it.
//
// Each sign-in's cookie has its own name, ending in the start of its
// connection's id. Browsers key cookies by host and ignore the port, so with
// one shared name the second of two sign-ins open at once (two signed-out
// tabs, or previews on two ports) replaced the first one's cookie, and the
// first was refused.
//
// The subscribe must also be one a browser marks as made by the dashboard
// itself (an allowed Origin, and Sec-Fetch-Site: same-origin). Without that, a
// page on another site could make a browser subscribe to someone else's
// connection and so be handed a valid cookie for it. Page script cannot set
// those headers. Browsers send Sec-Fetch-Site only to secure origins, so a
// dashboard on plain http (dev on a LAN address) is judged by its Origin alone;
// an https dashboard always needs both. On plain http with
// POCKETBASE_ALLOWED_ORIGINS unset, every origin is allowed, so that guard is
// open there until the list is set (it is open the same way for CORS).
//
// Leans on PocketBase internals (the @oauth2 topic, the redirect routes, the
// failure redirect, the realtime client store); signin_binding_test.go pins
// them.

const (
	// signInCookieNameHTTPS begins the name when the dashboard is served over https.
	// The __Host- prefix makes the browser refuse the cookie unless this exact
	// host set it with Secure and Path=/ and no Domain, so a sibling subdomain
	// cannot plant one.
	signInCookieNameHTTPS = "__Host-kindred_signin"
	// signInCookieName is the http fallback (dev on LAN addresses and worktree
	// ports): a browser drops a Secure cookie set over plain http, and
	// __Host- requires Secure.
	signInCookieName = "kindred_signin"
	// signInCookieMaxAge bounds an unfinished sign-in: long enough for the
	// identity provider's passkey prompt, short enough not to linger.
	signInCookieMaxAge = 600
	// signInCookieSuffixLength is how much of the connection id ends the name:
	// enough that two sign-ins never share one. It is not a secret.
	signInCookieSuffixLength = 12
	// signInCookieValueLength is the random value's length: 48 characters
	// from a 62-letter alphabet, about 285 bits.
	signInCookieValueLength = 48

	// signInBindingStoreKey holds a *signInBinding in the realtime client's store.
	signInBindingStoreKey = "kindredSignInBinding"

	// oauth2Topic is PocketBase's realtime topic for the redirect's result
	// (apis.oauth2SubscriptionTopic, unexported).
	oauth2Topic = "@oauth2"
	// oauth2RedirectPath is PocketBase's redirect route, GET and POST.
	oauth2RedirectPath = "/api/oauth2-redirect"
	// oauth2FailureLocation is the redirect PocketBase sends on any failure
	// (apis.oauth2RedirectFailurePath, unexported). Caddy rewrites it to
	// /oauth2-complete.html?status=failure, which tells the person sign-in
	// failed and closes the popup.
	oauth2FailureLocation = "../_/#/auth/oauth2-redirect-failure"

	signInRefusedMessage = "Sign-in was not started in this browser. Close this window and try again."
)

// signInBinding is what the subscribe stored for the redirect to check.
type signInBinding struct {
	cookieName string
	value      string
}

// SignInBindingConfig configures RegisterSignInBinding.
type SignInBindingConfig struct {
	// AllowedOrigins is the origin list PocketBase's CORS answers (main.go's
	// servedOrigins). Empty means every origin, as it does for CORS;
	// Sec-Fetch-Site still applies wherever the browser sends it.
	AllowedOrigins []string
}

// ParseOrigins splits a comma-separated origin list, trimming each entry and
// dropping blanks. main.go builds PocketBase's --origins flag with it too, so
// CORS and the binding read one list the same way.
func ParseOrigins(value string) []string {
	out := []string{}
	for _, p := range strings.Split(value, ",") {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, p)
		}
	}
	return out
}

// RegisterSignInBinding binds the @oauth2 subscribe hook and the redirect
// middleware.
func RegisterSignInBinding(app core.App, cfg SignInBindingConfig) {
	allowed := newOriginMatcher(cfg.AllowedOrigins)

	app.OnRealtimeSubscribeRequest().BindFunc(func(e *core.RealtimeSubscribeRequestEvent) error {
		// PocketBase keys subscriptions by their exact string and checks
		// HasSubscription("@oauth2") on the redirect, so an exact match here
		// covers every subscribe that could receive a code.
		if !slices.Contains(e.Subscriptions, oauth2Topic) {
			// Subscribing replaces every earlier subscription, @oauth2 included.
			e.Client.Unset(signInBindingStoreKey)
			return e.Next() //nolint:wrapcheck // standard PocketBase hook pattern
		}
		origin := e.Request.Header.Get("Origin")
		if !allowed(origin) || !sameOriginFetch(origin, e.Request.Header.Get("Sec-Fetch-Site")) {
			e.Client.Unset(signInBindingStoreKey)
			return e.ForbiddenError("Sign-in must be started from the dashboard.", nil)
		}
		secure := strings.HasPrefix(strings.ToLower(origin), "https://")
		b := &signInBinding{
			cookieName: signInCookieNameFor(e.Client.Id(), secure),
			value:      security.RandomString(signInCookieValueLength),
		}
		e.Client.Set(signInBindingStoreKey, b)
		e.SetCookie(newSignInCookie(b.cookieName, b.value, signInCookieMaxAge, secure))
		return e.Next() //nolint:wrapcheck // standard PocketBase hook pattern
	})

	app.OnServe().BindFunc(func(se *core.ServeEvent) error {
		se.Router.Bind(&hook.Handler[*core.RequestEvent]{
			Id:   "kindredSignInBinding",
			Func: checkSignInBinding,
		})
		return se.Next() //nolint:wrapcheck // standard PocketBase hook pattern
	})
}

// checkSignInBinding runs ahead of PocketBase's redirect handler and lets the
// request through only when it carries the cookie the subscribe set.
func checkSignInBinding(e *core.RequestEvent) error {
	if e.Request.Pattern != http.MethodGet+" "+oauth2RedirectPath &&
		e.Request.Pattern != http.MethodPost+" "+oauth2RedirectPath {
		return e.Next() //nolint:wrapcheck // standard PocketBase hook pattern
	}

	state := e.Request.URL.Query().Get("state")
	if e.Request.Method == http.MethodPost {
		// response_mode=form_post. A browser sends the Lax cookie on this POST
		// only when the identity provider is on the same site as the
		// dashboard; a cross-site form_post provider arrives without it and is
		// refused. Kindred's provider answers in query mode (the GET above).
		// The router makes the body re-readable, so PocketBase can bind it again.
		form := struct {
			State string `form:"state" json:"state"`
		}{}
		if err := e.BindBody(&form); err != nil {
			return refuseSignIn(e, nil, "", "unreadable body")
		}
		state = form.State
	}
	if state == "" {
		return refuseSignIn(e, nil, "", "no state")
	}
	client, err := e.App.SubscriptionsBroker().ClientById(state)
	if err != nil || client.IsDiscarded() || !client.HasSubscription(oauth2Topic) {
		return refuseSignIn(e, nil, state, "no waiting sign-in")
	}
	b, _ := client.Get(signInBindingStoreKey).(*signInBinding)
	if b == nil {
		return refuseSignIn(e, client, state, "sign-in not bound to a browser")
	}
	cookie, err := e.Request.Cookie(b.cookieName)
	if err != nil || subtle.ConstantTimeCompare([]byte(cookie.Value), []byte(b.value)) != 1 {
		return refuseSignIn(e, client, state, "sign-in cookie missing or wrong")
	}

	// One use: PocketBase unsubscribes @oauth2 after delivering, and the
	// binding goes with it, so the cookie matches nothing from here on. Caddy's
	// rewrite of this redirect replaces the response and drops the clearing
	// Set-Cookie below; the cookie then lapses with its Max-Age.
	client.Unset(signInBindingStoreKey)
	e.SetCookie(newSignInCookie(b.cookieName, "", -1, strings.HasPrefix(b.cookieName, signInCookieNameHTTPS)))
	return e.Next() //nolint:wrapcheck // standard PocketBase hook pattern
}

// refuseSignIn sends the popup to the same failure page PocketBase uses. When
// a sign-in is waiting on client it is ended with an error and no code, so the
// tab waiting for it fails at once instead of hanging until the connection
// idles out. The cookie is left to lapse: with the binding gone it matches
// nothing.
func refuseSignIn(e *core.RequestEvent, client subscriptions.Client, state, reason string) error {
	slog.Warn("Sign-in redirect refused", "reason", reason, "ip", e.RealIP())
	if client != nil {
		data, _ := json.Marshal(map[string]string{"state": state, "error": signInRefusedMessage})
		client.Send(subscriptions.Message{Name: oauth2Topic, Data: data})
		client.Unsubscribe(oauth2Topic)
		client.Unset(signInBindingStoreKey)
	}
	status := http.StatusTemporaryRedirect
	if e.Request.Method != http.MethodGet {
		status = http.StatusSeeOther
	}
	return e.Redirect(status, oauth2FailureLocation) //nolint:wrapcheck // standard PocketBase hook pattern
}

// signInCookieNameFor names the cookie of the sign-in waiting on the realtime
// connection clientID, which PocketBase generates from letters and digits. A
// connection that subscribes again gets the same name, so it replaces its own
// cookie.
func signInCookieNameFor(clientID string, secure bool) string {
	name := signInCookieName
	if secure {
		name = signInCookieNameHTTPS
	}
	return name + "_" + clientID[:min(len(clientID), signInCookieSuffixLength)]
}

func newSignInCookie(name, value string, maxAge int, secure bool) *http.Cookie {
	// Secure is false only for a plain-http dashboard, where a browser would
	// drop a Secure cookie and sign-in could never complete.
	return &http.Cookie{ //nolint:gosec // G124: see above
		Name:     name,
		Value:    value,
		Path:     "/",
		MaxAge:   maxAge,
		HttpOnly: true,
		Secure:   secure,
		// Lax rides the identity provider's top-level GET back to the
		// redirect, and no cross-site subrequest. Strict would be dropped on
		// that redirect whenever the provider is on another site (dev, previews).
		SameSite: http.SameSiteLaxMode,
	}
}

// sameOriginFetch reports whether a browser marked the request as made by the
// page's own origin. A Sec-Fetch-Site header, when present, must say
// same-origin. Browsers send it only to secure origins (https and localhost),
// so it may be absent only when origin is plain http; an https origin without
// it is refused.
func sameOriginFetch(origin, secFetchSite string) bool {
	if secFetchSite != "" {
		return secFetchSite == "same-origin"
	}
	return strings.HasPrefix(strings.ToLower(origin), "http://")
}

// newOriginMatcher matches an Origin header the way PocketBase's CORS matches
// --origins: "*" or an empty list allows any origin, otherwise an exact entry
// or a glob ("*" any run, "?" one character). Only http(s) origins pass, so the
// opaque "null" origin never does.
func newOriginMatcher(origins []string) func(string) bool {
	anyOrigin := len(origins) == 0
	patterns := make([]*regexp.Regexp, 0, len(origins))
	for _, o := range origins {
		if o == "*" {
			anyOrigin = true
			continue
		}
		p := regexp.QuoteMeta(o)
		p = strings.ReplaceAll(p, `\*`, ".*")
		p = strings.ReplaceAll(p, `\?`, ".")
		if re, err := regexp.Compile("^" + p + "$"); err == nil {
			patterns = append(patterns, re)
		}
	}
	return func(origin string) bool {
		lower := strings.ToLower(origin)
		if !strings.HasPrefix(lower, "http://") && !strings.HasPrefix(lower, "https://") {
			return false
		}
		if anyOrigin {
			return true
		}
		for _, re := range patterns {
			if re.MatchString(origin) {
				return true
			}
		}
		return false
	}
}
