import Foundation
import Synchronization

/// Follows the node's status on a queue of its own, where waiting on the core blocks nothing else.
final class TailnetWatcher: Sendable {
  /// How long one wait on the core lasts. A cancelled watcher ends within it.
  private static let wait: TimeInterval = 30

  /// The waits before reading the status again after a read fails, the last repeating. A read
  /// that still fails after all of them is reported as a failed node.
  private static let retryAfter: [TimeInterval] = [0.25, 0.5, 1, 2, 4]

  private let queue = DispatchQueue(label: "dev.nyte.tailscale.watch")
  private let cancelled = Atomic<Bool>(false)

  /// Calls `changed` on the watcher's queue with the status now, and again whenever it changes.
  func start(_ changed: @escaping @Sendable (TailnetStatus) -> Void) {
    queue.async { self.follow(after: 0, failures: 0, changed) }
  }

  func cancel() {
    cancelled.store(true, ordering: .relaxed)
  }

  /// Waits for one status newer than `seen`, then follows again. Runs on `queue`.
  private func follow(after seen: UInt64, failures: Int, _ changed: @escaping @Sendable (TailnetStatus) -> Void) {
    guard !cancelled.load(ordering: .relaxed) else {
      return
    }

    let snapshot: TailnetSnapshot
    do {
      snapshot = try TailnetCore.watch(after: seen, timeout: Self.wait)
    } catch {
      retry(after: seen, failures: failures + 1, error, changed)
      return
    }

    if snapshot.generation != seen, !cancelled.load(ordering: .relaxed) {
      changed(snapshot.status)
    }
    queue.async { self.follow(after: snapshot.generation, failures: 0, changed) }
  }

  /// Reads again after a wait. Once the reads have failed through every wait, it reports the
  /// failure and forgets the generation it saw, so the first good read is reported too.
  private func retry(
    after seen: UInt64,
    failures: Int,
    _ error: Error,
    _ changed: @escaping @Sendable (TailnetStatus) -> Void
  ) {
    var seen = seen
    if failures == Self.retryAfter.count {
      changed(.failed(message: error.localizedDescription))
      seen = 0
    }

    let wait = Self.retryAfter[min(failures, Self.retryAfter.count) - 1]
    queue.asyncAfter(deadline: .now() + wait) { self.follow(after: seen, failures: failures, changed) }
  }
}
