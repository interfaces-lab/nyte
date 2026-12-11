package cli

import (
	"bytes"
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"os/exec"
	"os/user"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"time"
)

const (
	shellEnvGuard     = "NYTE_SHELL_ENV"
	shellProbeTimeout = 4 * time.Second
)

var systemPaths = map[string]bool{
	"/usr/bin":               true,
	"/bin":                   true,
	"/usr/sbin":              true,
	"/sbin":                  true,
	"/usr/local/bin":         true,
	"/usr/local/sbin":        true,
	"/Library/Apple/usr/bin": true,
}

var skipShellVars = map[string]bool{
	"PATH":    true,
	"_":       true,
	"SHLVL":   true,
	"PWD":     true,
	"OLDPWD":  true,
	"PS1":     true,
	"PS2":     true,
	"PROMPT":  true,
	"RPROMPT": true,
	"HOME":    true,
}

func resolveShellEnv(ctx context.Context, log *slog.Logger, home string) {
	if os.Getenv(shellEnvGuard) != "" {
		return
	}

	currentPath := os.Getenv("PATH")
	if !hasOnlySystemPaths(currentPath) {
		if _, err := exec.LookPath("node"); err == nil {
			return
		}
	}

	shell := userShell(ctx)
	probed, err := probeShell(ctx, shell, home)
	if err != nil {
		log.Warn("couldn't read the login shell environment; using fallback paths", "shell", shell, "error", err)
	}

	for k, v := range probed {
		if strings.HasPrefix(k, "NYTE_") || skipShellVars[k] {
			continue
		}
		if _, exists := os.LookupEnv(k); !exists {
			_ = os.Setenv(k, v)
		}
	}

	if merged := buildServerPath(currentPath, probed["PATH"], home, os.Getenv("NVM_DIR")); merged != "" && merged != currentPath {
		_ = os.Setenv("PATH", merged)
	}
}

func hasOnlySystemPaths(pathEnv string) bool {
	for dir := range strings.SplitSeq(pathEnv, string(os.PathListSeparator)) {
		if dir != "" && !systemPaths[filepath.Clean(dir)] {
			return false
		}
	}

	return true
}

func userShell(ctx context.Context) string {
	if shell := os.Getenv("SHELL"); shell != "" {
		return shell
	}

	defaultShell := "/bin/sh"
	if runtime.GOOS == "darwin" {
		defaultShell = "/bin/zsh"
	}

	current, err := user.Current()
	if err != nil || current.Username == "" {
		return defaultShell
	}

	if runtime.GOOS == "darwin" {
		lookupCtx, cancel := context.WithTimeout(ctx, shellProbeTimeout)
		out, dsclErr := exec.CommandContext(lookupCtx, "dscl", ".", "-read", "/Users/"+current.Username, "UserShell").Output()
		cancel()
		if dsclErr == nil {
			for line := range strings.SplitSeq(string(out), "\n") {
				if shell, ok := strings.CutPrefix(line, "UserShell:"); ok {
					if trimmed := strings.TrimSpace(shell); trimmed != "" {
						return trimmed
					}
				}
			}
		}
		return defaultShell
	}

	data, err := os.ReadFile("/etc/passwd")
	if err == nil {
		prefix := current.Username + ":"
		for line := range strings.SplitSeq(string(data), "\n") {
			if strings.HasPrefix(line, prefix) {
				if fields := strings.Split(line, ":"); len(fields) >= 7 {
					if trimmed := strings.TrimSpace(fields[6]); trimmed != "" {
						return trimmed
					}
				}
			}
		}
	}
	return defaultShell
}

func probeShell(ctx context.Context, shell, home string) (map[string]string, error) {
	marker := "__NYTE_ENV_" + rand.Text() + "__"
	script := fmt.Sprintf("printf '%%s' '%s'; /usr/bin/env -0; printf '%%s' '%s'", marker, marker)
	if filepath.Base(shell) == "nu" {
		script = fmt.Sprintf("print -n '%s'; ^/usr/bin/env -0; print -n '%s'", marker, marker)
	}

	var lastErr error
	m := []byte(marker)

	for _, args := range [][]string{{"-l", "-i", "-c", script}, {"-l", "-c", script}} {
		probeCtx, cancel := context.WithTimeout(ctx, shellProbeTimeout)
		cmd := exec.CommandContext(probeCtx, shell, args...)
		cmd.Dir = home
		cmd.Env = append(os.Environ(), shellEnvGuard+"=1")
		cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
		cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }
		cmd.WaitDelay = 500 * time.Millisecond

		out, err := cmd.Output()
		cancel()
		if err != nil {
			lastErr = err

			continue
		}

		_, rest, ok := bytes.Cut(out, m)
		if !ok {
			lastErr = errors.New("shell output missing opening marker")

			continue
		}
		payload, _, ok := bytes.Cut(rest, m)
		if !ok {
			lastErr = errors.New("shell output missing closing marker")

			continue
		}

		result := map[string]string{}
		for entry := range bytes.SplitSeq(payload, []byte{0}) {
			if k, v, ok := strings.Cut(string(entry), "="); ok && k != "" {
				result[k] = v
			}
		}

		return result, nil
	}

	return nil, lastErr
}

func buildServerPath(currentPath, shellPath, home, nvmDir string) string {
	sources := []string{currentPath, shellPath}
	if hasOnlySystemPaths(currentPath) {
		sources = []string{shellPath, currentPath}
	}

	seen := make(map[string]bool, 16)
	dirs := make([]string, 0, 16)
	add := func(dir string) {
		if dir == "" {
			return
		}
		cleaned := filepath.Clean(dir)
		if seen[cleaned] {
			return
		}
		seen[cleaned] = true
		dirs = append(dirs, cleaned)
	}

	for _, source := range sources {
		for dir := range strings.SplitSeq(source, string(os.PathListSeparator)) {
			add(dir)
		}
	}

	addDir := func(dir string) {
		cleaned := filepath.Clean(dir)
		if seen[cleaned] {
			return
		}
		if info, err := os.Stat(cleaned); err == nil && info.IsDir() {
			seen[cleaned] = true
			dirs = append(dirs, cleaned)
		}
	}
	if runtime.GOOS == "darwin" {
		for _, dir := range []string{"/opt/homebrew/bin", "/opt/homebrew/sbin", "/usr/local/bin"} {
			addDir(dir)
		}
	}
	if home != "" {
		for _, rel := range []string{
			".volta/bin", ".local/share/mise/shims", ".asdf/shims", ".fnm/current/bin",
			".nodenv/shims", ".local/bin", ".bun/bin", "go/bin", ".cargo/bin",
		} {
			addDir(filepath.Join(home, rel))
		}
	}

	if !slices.ContainsFunc(dirs, func(dir string) bool { return isExecutableFile(filepath.Join(dir, "node")) }) {
		add(newestNVMNodeBin(home, nvmDir))
	}

	return strings.Join(dirs, string(os.PathListSeparator))
}

func newestNVMNodeBin(home, nvmDir string) string {
	root := nvmDir
	if root == "" && home != "" {
		root = filepath.Join(home, ".nvm")
	}
	if root == "" {
		return ""
	}

	versionsDir := filepath.Join(root, "versions", "node")
	entries, err := os.ReadDir(versionsDir)
	if err != nil {
		return ""
	}

	var (
		best    [3]int
		bestBin string
	)
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		ver, ok := parseSemver(entry.Name())
		if !ok || (bestBin != "" && slices.Compare(ver[:], best[:]) <= 0) {
			continue
		}
		binDir := filepath.Join(versionsDir, entry.Name(), "bin")
		if !isExecutableFile(filepath.Join(binDir, "node")) {
			continue
		}
		best, bestBin = ver, binDir
	}

	return bestBin
}

func parseSemver(name string) ([3]int, bool) {
	a, rest, ok1 := strings.Cut(strings.TrimPrefix(name, "v"), ".")
	b, c, ok2 := strings.Cut(rest, ".")
	major, e1 := strconv.Atoi(a)
	minor, e2 := strconv.Atoi(b)
	patch, e3 := strconv.Atoi(c)
	return [3]int{major, minor, patch}, ok1 && ok2 && e1 == nil && e2 == nil && e3 == nil
}

func isExecutableFile(path string) bool {
	info, err := os.Stat(path)

	return err == nil && !info.IsDir() && info.Mode()&0o111 != 0
}
