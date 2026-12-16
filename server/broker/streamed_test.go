package broker

import (
	"testing"
	"testing/synctest"
)

// TestStoppingWaitsForAShowInFlightUnlessTheCallIsCanceled holds stop to its
// two promises: nothing shows after the call's result, and a show that waits
// on the call to end can't hold the call up once it is canceled.
func TestStoppingWaitsForAShowInFlightUnlessTheCallIsCanceled(t *testing.T) {
	t.Parallel()

	for _, canceling := range []bool{false, true} {
		synctest.Test(t, func(t *testing.T) {
			inShow, letGo, canceled := make(chan struct{}), make(chan struct{}), make(chan struct{})
			s := &streamed{
				show: func(string) {
					close(inShow)
					<-letGo
				},
				canceled: canceled,
				showing:  make(chan struct{}, 1),
				pending:  []byte("partial\n"),
			}
			go s.flush()
			<-inShow

			stopped := make(chan struct{})
			go func() {
				s.stop()
				close(stopped)
			}()
			synctest.Wait()
			select {
			case <-stopped:
				t.Fatal("stop returned while show was running and the call went on")
			default:
			}

			if canceling {
				close(canceled)
				<-stopped
				close(letGo)
				return
			}
			close(letGo)
			<-stopped
		})
	}
}
