package ports

import (
	"context"
	"errors"
	"io"
	"net"
	"sync"

	"github.com/interfaces-lab/nyte/server/internal/data"
)

// Relay copies both ways until both peers finish or either side resets.
func Relay(conn *net.TCPConn, stream *data.Stream) error {
	var (
		once   sync.Once
		failed error
	)
	fail := func(err error) {
		once.Do(func() {
			failed = err
			_ = conn.SetLinger(0)
			_ = conn.Close()
			stream.Reset(err.Error())
		})
	}

	var directions sync.WaitGroup
	directions.Go(func() {
		// After a half-close the other copy has finished and cannot wake an idle TCP read on reset.
		stop := context.AfterFunc(stream.Context(), func() { _ = conn.CloseRead() })
		_, err := io.Copy(stream, conn)
		stop()
		if err == nil {
			err = stream.CloseWrite()
		}
		if err != nil {
			fail(err)
		}
	})
	directions.Go(func() {
		_, err := io.Copy(conn, stream)
		if err == nil {
			err = conn.CloseWrite()
		}
		if err != nil {
			fail(err)
		}
	})
	directions.Wait()

	if failed != nil {
		_ = stream.Close()
		return failed
	}
	return errors.Join(stream.Close(), conn.Close())
}
