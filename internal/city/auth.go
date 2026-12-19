package city

import (
	"bufio"
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// Secrets come from a file named by a flag, else from systemd's credentials
// directory (LoadCredential=), else from an environment variable. A secret
// file must not be readable by group or others, unless it is in the
// credentials directory and that directory is closed to them (see
// CheckSecretMode).
const (
	PasswordCredential = "orion-city-password"
	ReporterCredential = "orion-city-reporter-tokens"
	PasswordEnv        = "ORION_CITY_PASSWORD"
	ReporterEnv        = "ORION_CITY_REPORTER_TOKEN"

	minPasswordLen = 12
	minTokenLen    = 32
	sessionTTL     = 30 * 24 * time.Hour
	maxSessions    = 1000
	// At most loginFails failed logins per loginWindow, from anyone; past
	// that, logins are refused until the window moves on.
	loginFails  = 5
	loginWindow = time.Minute
	// SessionCookie holds a private-view session id.
	SessionCookie = "orion_city_session"
)

// Auth holds the owner password, the reporter tokens and the sessions.
type Auth struct {
	password  [32]byte // sha256 of the password
	hasPass   bool
	reporters []reporter
	now       func() time.Time

	mu       sync.Mutex
	sessions map[[32]byte]time.Time // sha256(session id) → expiry
	fails    []time.Time
}

type reporter struct {
	name string // "" for a shared token: the report names its machine
	hash [32]byte
}

// SecretSource says where to find a secret.
type SecretSource struct {
	File       string // a flag's file; "" to look further
	Credential string // name in $CREDENTIALS_DIRECTORY
	Env        string // environment variable
}

// readSecret returns the secret's text and where it came from ("" if none).
func readSecret(s SecretSource, getenv func(string) string) (text, from string, err error) {
	path := s.File
	if path == "" {
		if dir := getenv("CREDENTIALS_DIRECTORY"); dir != "" && s.Credential != "" {
			p := filepath.Join(dir, s.Credential)
			if _, err := os.Stat(p); err == nil {
				path = p
			}
		}
	}
	if path != "" {
		f, err := os.Open(path)
		if err != nil {
			return "", "", err
		}
		defer func() { _ = f.Close() }()
		fi, err := f.Stat()
		if err != nil {
			return "", "", err
		}
		if err := CheckSecretMode(path, fi, getenv); err != nil {
			return "", "", err
		}
		var b bytes.Buffer
		if _, err := b.ReadFrom(f); err != nil {
			return "", "", err
		}
		return b.String(), path, nil
	}
	if v := getenv(s.Env); v != "" {
		return v, "$" + s.Env, nil
	}
	return "", "", nil
}

// LoadAuth reads the password and reporter tokens. Either may be absent:
// with no password the private view needs Orion's own token; with no
// reporter tokens, nothing can push reports.
func LoadAuth(pass, tokens SecretSource, getenv func(string) string) (*Auth, error) {
	a := &Auth{now: time.Now, sessions: map[[32]byte]time.Time{}}
	p, from, err := readSecret(pass, getenv)
	if err != nil {
		return nil, fmt.Errorf("city password: %w", err)
	}
	if p = strings.TrimRight(p, "\r\n"); p != "" {
		if len(p) < minPasswordLen {
			return nil, fmt.Errorf("city password from %s is shorter than %d characters", from, minPasswordLen)
		}
		a.password, a.hasPass = sha256.Sum256([]byte(p)), true
	}
	t, from, err := readSecret(tokens, getenv)
	if err != nil {
		return nil, fmt.Errorf("city reporter tokens: %w", err)
	}
	sc := bufio.NewScanner(strings.NewReader(t))
	for n := 1; sc.Scan(); n++ {
		line := strings.TrimSpace(sc.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		var r reporter
		tok := line
		if name, rest, ok := strings.Cut(line, " "); ok {
			r.name, tok = name, strings.TrimSpace(rest)
		}
		if len(tok) < minTokenLen {
			return nil, fmt.Errorf("city reporter token on line %d of %s is shorter than %d characters", n, from, minTokenLen)
		}
		r.hash = sha256.Sum256([]byte(tok))
		a.reporters = append(a.reporters, r)
	}
	return a, nil
}

// HasPassword reports whether a login password is set.
func (a *Auth) HasPassword() bool { return a.hasPass }

// HasReporters reports whether any reporter token is set.
func (a *Auth) HasReporters() bool { return len(a.reporters) > 0 }

// Reporter checks a bearer token in constant time. It returns the machine
// name the token is bound to ("" for a shared token) and whether it is valid.
func (a *Auth) Reporter(token string) (name string, ok bool) {
	if token == "" {
		return "", false
	}
	h := sha256.Sum256([]byte(token))
	for _, r := range a.reporters { // no early exit
		if subtle.ConstantTimeCompare(h[:], r.hash[:]) == 1 && !ok {
			name, ok = r.name, true
		}
	}
	return name, ok
}

var errRateLimited = errors.New("too many failed logins; try again in a minute")

// Login checks the password and returns a new session id.
func (a *Auth) Login(password string) (string, error) {
	if !a.hasPass {
		return "", errors.New("no city password is set")
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	now := a.now()
	keep := a.fails[:0]
	for _, t := range a.fails {
		if now.Sub(t) < loginWindow {
			keep = append(keep, t)
		}
	}
	a.fails = keep
	if len(a.fails) >= loginFails {
		return "", errRateLimited
	}
	h := sha256.Sum256([]byte(password))
	if subtle.ConstantTimeCompare(h[:], a.password[:]) != 1 {
		a.fails = append(a.fails, now)
		return "", errors.New("wrong password")
	}
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	sid := hex.EncodeToString(b)
	a.prune(now)
	if len(a.sessions) >= maxSessions {
		var oldest [32]byte
		var at time.Time
		for k, exp := range a.sessions {
			if at.IsZero() || exp.Before(at) {
				oldest, at = k, exp
			}
		}
		delete(a.sessions, oldest)
	}
	a.sessions[sha256.Sum256([]byte(sid))] = now.Add(sessionTTL)
	return sid, nil
}

func (a *Auth) prune(now time.Time) {
	for k, exp := range a.sessions {
		if !now.Before(exp) {
			delete(a.sessions, k)
		}
	}
}

// Valid reports whether sid is a live session.
func (a *Auth) Valid(sid string) bool {
	if sid == "" {
		return false
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	exp, ok := a.sessions[sha256.Sum256([]byte(sid))]
	return ok && a.now().Before(exp)
}

// Logout ends a session.
func (a *Auth) Logout(sid string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	delete(a.sessions, sha256.Sum256([]byte(sid)))
}
