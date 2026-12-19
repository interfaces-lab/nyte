package ports

import (
	"errors"
	"io"
	"net"
	"sync"

	"github.com/interfaces-lab/nyte/server/internal/data"
)

// Relay copies bytes in both directions between conn and stream, preserving half-closes
// and aborting both sides on the first error.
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
		_, err := io.Copy(stream, conn)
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
		// Join stream's reader goroutine and release its ring buffer.
		_ = stream.Close()
		return failed
	}
	return errors.Join(stream.Close(), conn.Close())
}
