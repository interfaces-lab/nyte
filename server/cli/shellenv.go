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
	"path/filepath"
	"runtime"
	"slices"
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

// resolveShellEnv fills in the environment a server started from the Dock
// or launchd lacks. When PATH holds only the system's folders or finds no
// node, it reads the owner's login shell's environment, adds the variables
// the server doesn't have, and puts the shell's PATH and the usual tool
// folders on its own.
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

	shell := os.Getenv("SHELL")
	if shell == "" {
		shell = "/bin/sh"
		if runtime.GOOS == "darwin" {
			shell = "/bin/zsh"
		}
	}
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

// hasOnlySystemPaths reports whether every folder in pathEnv is one the
// system puts there.
func hasOnlySystemPaths(pathEnv string) bool {
	for dir := range strings.SplitSeq(pathEnv, string(os.PathListSeparator)) {
		if dir != "" && !systemPaths[filepath.Clean(dir)] {
			return false
		}
	}

	return true
}

// probeShell runs shell as a login shell, interactive first, and reads the
// environment it prints between two markers, so a greeting it prints is
// left out.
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
		_, rest, opened := bytes.Cut(out, m)
		payload, _, closed := bytes.Cut(rest, m)
		switch {
		case err != nil:
			lastErr = err
			continue
		case !opened || !closed:
			lastErr = errors.New("the shell didn't print its environment between the markers")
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

// buildServerPath merges currentPath and shellPath, the shell's first when
// currentPath holds only the system's folders, then adds the tool folders
// that exist and, when none of them holds node, the newest nvm one.
func buildServerPath(currentPath, shellPath, home, nvmDir string) string {
	sources := []string{currentPath, shellPath}
	if hasOnlySystemPaths(currentPath) {
		sources = []string{shellPath, currentPath}
	}

	seen := map[string]bool{}
	var dirs []string
	add := func(dir string) {
		if dir == "" {
			return
		}
		if dir = filepath.Clean(dir); !seen[dir] {
			seen[dir] = true
			dirs = append(dirs, dir)
		}
	}
	for _, source := range sources {
		for dir := range strings.SplitSeq(source, string(os.PathListSeparator)) {
			add(dir)
		}
	}

	// Then the folders the usual installers put tools in, where they exist.
	var tools []string
	if runtime.GOOS == "darwin" {
		tools = append(tools, "/opt/homebrew/bin", "/opt/homebrew/sbin", "/usr/local/bin")
	}
	if home != "" {
		for _, rel := range []string{
			".volta/bin", ".local/share/mise/shims", ".asdf/shims", ".fnm/current/bin",
			".nodenv/shims", ".local/bin", ".bun/bin", "go/bin", ".cargo/bin",
		} {
			tools = append(tools, filepath.Join(home, rel))
		}
	}
	for _, dir := range tools {
		if info, err := os.Stat(dir); err == nil && info.IsDir() {
			add(dir)
		}
	}

	if !slices.ContainsFunc(dirs, func(dir string) bool { return isExecutableFile(filepath.Join(dir, "node")) }) {
		add(newestNVMNodeBin(home, nvmDir))
	}

	return strings.Join(dirs, string(os.PathListSeparator))
}

// newestNVMNodeBin is the bin folder of the newest Node that nvm installed,
// or "" when there is none.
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
		var ver [3]int
		if n, _ := fmt.Sscanf(entry.Name(), "v%d.%d.%d", &ver[0], &ver[1], &ver[2]); n != 3 || bestBin != "" && slices.Compare(ver[:], best[:]) <= 0 {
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

func isExecutableFile(path string) bool {
	info, err := os.Stat(path)

	return err == nil && !info.IsDir() && info.Mode()&0o111 != 0
}
