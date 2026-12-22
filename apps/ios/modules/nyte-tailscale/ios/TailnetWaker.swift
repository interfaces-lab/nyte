import ExpoModulesCore
import Foundation

final class TailnetWaker: @unchecked Sendable {
  private let lock = NSLock()
  private var waiting: [Promise] = []
  private var longestAway = Duration.zero

  func wake(away: Duration, _ promise: Promise, on queue: DispatchQueue) {
    lock.lock()
    longestAway = max(longestAway, away)
    waiting.append(promise)
    let scheduled = waiting.count > 1
    lock.unlock()

    if !scheduled {
      queue.async { self.run() }
    }
  }

  private func run() {
    TailnetSessionPool.shared.retireCurrent()

    lock.lock()
    let away = longestAway
    let promises = waiting
    longestAway = .zero
    waiting = []
    lock.unlock()

    var failure: Error?
    do {
      try TailnetCore.wake(away: away)
    } catch {
      failure = error
    }

    for promise in promises {
      if let failure {
        promise.reject(failure)
      } else {
        promise.resolve()
      }
    }
  }
}
