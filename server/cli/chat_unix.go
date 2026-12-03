//go:build unix

package cli

import (
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
)

func openChat(e *env, args []string) error {
	app, looked := findChatApp()
	if app == "" {
		return &failure{
			reason:   "chat_app_missing",
			exit:     exitFailed,
			headline: "Can't open the chat: the terminal app, nyte-tui, isn't installed",
			rows:     []row{{"Looked in", looked}, {"And on", "PATH"}},
			next:     []step{{label: "Use the server's API instead", argv: []string{"nyte", "api", "list"}}},
		}
	}

	if e.home != "" {
		args = append([]string{"--home", e.home}, args...)
	}

	return syscall.Exec(app, append([]string{"nyte-tui"}, args...), os.Environ())
}

func findChatApp() (string, string) {
	executable, err := os.Executable()
	if err == nil {
		executable, err = filepath.EvalSymlinks(executable)
	}

	beside := ""

	if err == nil {
		beside = filepath.Dir(executable)

		candidate := filepath.Join(beside, "nyte-tui")

		if info, statErr := os.Stat(candidate); statErr == nil && !info.IsDir() {
			return candidate, beside
		}
	}

	if onPath, pathErr := exec.LookPath("nyte-tui"); pathErr == nil {
		return onPath, beside
	}

	return "", beside
}

func detached() *syscall.SysProcAttr {
	return &syscall.SysProcAttr{Setsid: true}
}
