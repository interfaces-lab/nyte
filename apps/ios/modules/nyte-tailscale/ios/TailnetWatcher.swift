import Foundation
import Synchronization

final class TailnetWatcher: Sendable {
  private static let wait: TimeInterval = 30

  private static let retryAfter: [TimeInterval] = [0.25, 0.5, 1, 2, 4]

  private let queue = DispatchQueue(label: "dev.nyte.tailscale.watch")
  private let cancelled = Atomic<Bool>(false)

  func start(_ changed: @escaping @Sendable (TailnetStatus) -> Void) {
    queue.async { self.follow(after: 0, failures: 0, changed) }
  }

  func cancel() {
    cancelled.store(true, ordering: .relaxed)
  }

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
