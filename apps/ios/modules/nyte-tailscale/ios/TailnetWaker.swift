import ExpoModulesCore
import Foundation

/// Readies the node after the app was suspended, one wake at a time. A wake asked for while one
/// runs shares its outcome instead of queueing another.
///
/// A wake settles once the core has checked or replaced its proxy and the node has rebound and
/// re-STUNed, and the pooled `URLSession` is retired, so the next dial uses fresh connections.
final class TailnetWaker: @unchecked Sendable {
  private let lock = NSLock()
  /// The promises the running wake settles, or nil when none runs. Touched under `lock`.
  private var waiting: [Promise]?

  /// Settles `promise` with the running wake's outcome, or starts one on `queue`, where it blocks
  /// on the core.
  func wake(_ promise: Promise, on queue: DispatchQueue) {
    lock.lock()
    if waiting != nil {
      waiting?.append(promise)
      lock.unlock()
      return
    }
    waiting = [promise]
    lock.unlock()

    queue.async { self.run() }
  }

  private func run() {
    TailnetSessionPool.shared.retireCurrent()

    var failure: Error?
    do {
      try TailnetCore.wake()
    } catch {
      failure = error
    }

    lock.lock()
    let promises = waiting ?? []
    waiting = nil
    lock.unlock()

    for promise in promises {
      if let failure {
        promise.reject(failure)
      } else {
        promise.resolve()
      }
    }
  }
}
