import Foundation

/// Joins the tailnet and dials the Mac this device last reached while the app's JavaScript is still
/// loading, and keeps that connection until JavaScript asks for the same one.
final class TailnetLaunch: @unchecked Sendable {
  static let shared = TailnetLaunch()

  private static let key = "nyte.tailscale.launch"

  private static let joinWithin: TimeInterval = 15

  private static let unclaimedFor: TimeInterval = 15

  private enum State {
    case idle
    case joining(URL)
    case dialled(URL, TailnetEarlySocket)
    case over
  }

  private let queue = DispatchQueue(label: "dev.nyte.tailscale.launch", qos: .userInitiated)
  private let lock = NSLock()
  private var state = State.idle

  static func remember(_ url: URL) {
    if UserDefaults.standard.url(forKey: key) != url {
      UserDefaults.standard.set(url, forKey: key)
    }
  }

  static func forget() {
    UserDefaults.standard.removeObject(forKey: key)
  }

  func begin() {
    guard let url = UserDefaults.standard.url(forKey: Self.key) else {
      return
    }
    lock.withLock { state = .joining(url) }
    queue.async { self.join(url) }
  }

  /// The early connection to this address, or nil when there is none and the caller has to dial.
  /// It answers once: whatever it says, no early connection is left afterwards.
  func claim(_ url: URL) -> TailnetEarlySocket? {
    let before = lock.withLock {
      defer { state = .over }
      return state
    }
    guard case .dialled(let dialled, let socket) = before else {
      return nil
    }
    guard dialled == url, !socket.hasEnded else {
      socket.close()
      return nil
    }

    return socket
  }

  private func join(_ url: URL) {
    // JavaScript starts the node too and shows what went wrong, so a failure here ends quietly.
    guard (try? TailnetNode.start(controlURL: "")) != nil, isRunning() else {
      return
    }

    let dialled = lock.withLock {
      guard case .joining = state else {
        return false
      }
      state = .dialled(url, TailnetEarlySocket(url: url))
      return true
    }
    if dialled {
      queue.asyncAfter(deadline: .now() + Self.unclaimedFor) { self.expire() }
    }
  }

  private func isRunning() -> Bool {
    let deadline = Date().addingTimeInterval(Self.joinWithin)
    var seen: UInt64 = 0

    while deadline.timeIntervalSinceNow > 0 {
      guard let snapshot = try? TailnetCore.watch(after: seen, timeout: deadline.timeIntervalSinceNow) else {
        return false
      }
      switch snapshot.status {
      case .running:
        return true
      case .stopped, .needsLogin, .needsApproval, .failed:
        return false
      case .starting:
        seen = snapshot.generation
      }
    }

    return false
  }

  private func expire() {
    let unclaimed = lock.withLock {
      defer { state = .over }
      return state
    }
    if case .dialled(_, let socket) = unclaimed {
      socket.close()
    }
  }
}
