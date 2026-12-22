package cli

import (
	"context"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"net/http/pprof"
	"os"
	"time"
)

const profileVariable = "NYTE_PPROF"

func serveProfiles(ctx context.Context, log *slog.Logger, socket string) {
	if os.Getenv(profileVariable) != "1" {
		return
	}
	_ = os.Remove(socket)
	listener, err := (&net.ListenConfig{}).Listen(ctx, "unix", socket)
	if err != nil {
		log.Warn("couldn't serve Go's profiles", "socket", socket, "error", err)
		return
	}
	if err := os.Chmod(socket, 0o600); err != nil {
		_ = listener.Close()
		log.Warn("couldn't serve Go's profiles", "socket", socket, "error", err)
		return
	}
	defer os.Remove(socket)

	profiles := http.NewServeMux()
	profiles.HandleFunc("GET /debug/pprof/", pprof.Index)
	profiles.HandleFunc("GET /debug/pprof/cmdline", pprof.Cmdline)
	profiles.HandleFunc("GET /debug/pprof/profile", pprof.Profile)
	profiles.HandleFunc("GET /debug/pprof/symbol", pprof.Symbol)
	profiles.HandleFunc("GET /debug/pprof/trace", pprof.Trace)
	server := &http.Server{Handler: profiles, ReadHeaderTimeout: 5 * time.Second}
	stopped := context.AfterFunc(ctx, func() { _ = server.Close() })
	defer stopped()

	log.Info("serving Go's profiles", "socket", socket)
	if err := server.Serve(listener); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Warn("stopped serving Go's profiles", "error", err)
	}
}
