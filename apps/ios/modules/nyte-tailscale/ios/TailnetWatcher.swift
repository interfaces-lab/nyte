import Foundation
import Synchronization

/// Follows the node's status on a queue of its own, where waiting on the core blocks nothing else.
final class TailnetWatcher: Sendable {
  /// How long one wait on the core lasts. A cancelled watcher ends within it.
  private static let wait: TimeInterval = 30

  private let queue = DispatchQueue(label: "dev.nyte.tailscale.watch")
  private let cancelled = Atomic<Bool>(false)

  /// Calls `changed` on the watcher's queue with the status now, and again whenever it changes.
  func start(_ changed: @escaping @Sendable (TailnetStatus) -> Void) {
    queue.async { [self] in
      var seen: UInt64 = 0

      while !cancelled.load(ordering: .relaxed) {
        guard let snapshot = try? TailnetCore.watch(after: seen, timeout: Self.wait) else {
          changed(TailnetCore.status())
          return
        }

        if snapshot.generation != seen, !cancelled.load(ordering: .relaxed) {
          seen = snapshot.generation
          changed(snapshot.status)
        }
      }
    }
  }

  func cancel() {
    cancelled.store(true, ordering: .relaxed)
  }
}
