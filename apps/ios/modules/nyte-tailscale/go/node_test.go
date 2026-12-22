package main

import (
	"context"
	"errors"
	"net"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"
)

func TestDialSentAgainAfterALostFirstPacketConnectsOnTheSecond(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		var tries atomic.Int32
		began := time.Now()
		conn, err := hedgedDial(t.Context(), redialAfter, func(ctx context.Context) (net.Conn, error) {
			if tries.Add(1) == 1 {
				<-ctx.Done()
				return nil, ctx.Err()
			}
			near, _ := net.Pipe()
			return near, nil
		})
		if err != nil {
			t.Fatal(err)
		}
		defer conn.Close()

		if took := time.Since(began); took != redialAfter[1] {
			t.Errorf("connected after %v, want %v", took, redialAfter[1])
		}
		synctest.Wait()
		if got := tries.Load(); got != 2 {
			t.Errorf("dialled %d times, want 2", got)
		}
	})
}

func TestDialThatConnectsAtOnceIsSentOnce(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		var tries atomic.Int32
		conn, err := hedgedDial(t.Context(), redialAfter, func(context.Context) (net.Conn, error) {
			tries.Add(1)
			near, _ := net.Pipe()
			return near, nil
		})
		if err != nil {
			t.Fatal(err)
		}
		defer conn.Close()

		time.Sleep(time.Second)
		if got := tries.Load(); got != 1 {
			t.Errorf("dialled %d times, want 1", got)
		}
	})
}

func TestDialThatIsRefusedFailsWithoutAnotherTry(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		refused := errors.New("connection refused")
		began := time.Now()
		_, err := hedgedDial(t.Context(), redialAfter, func(context.Context) (net.Conn, error) { return nil, refused })
		if !errors.Is(err, refused) {
			t.Errorf("dial = %v, want %v", err, refused)
		}
		if took := time.Since(began); took != 0 {
			t.Errorf("refused after %v, want at once", took)
		}
	})
}

func TestDialThatConnectsLateIsClosed(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		var tries atomic.Int32
		late, far := net.Pipe()
		conn, err := hedgedDial(t.Context(), redialAfter, func(context.Context) (net.Conn, error) {
			if tries.Add(1) == 1 {
				time.Sleep(time.Second)
				return late, nil
			}
			near, _ := net.Pipe()
			return near, nil
		})
		if err != nil {
			t.Fatal(err)
		}
		defer conn.Close()

		if _, err := far.Read(make([]byte, 1)); err == nil {
			t.Error("the late connection is still open")
		}
	})
}
