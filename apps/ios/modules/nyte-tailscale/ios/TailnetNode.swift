import Foundation

/// The steps that take the node from off to signed in. Each blocks, so the module runs them on
/// its control queue.
enum TailnetNode {
  /// How long the coordination server may take to hand out a sign-in page.
  private static let pageWithin: TimeInterval = 20

  /// Starts the node with the identity this phone kept. A node that is already on stays as it is.
  static func start(controlURL: String) throws {
    try TailnetCore.start(
      directory: TailnetStateDirectory.prepare(),
      hostname: TailnetHostname.current,
      controlURL: controlURL
    )
  }

  /// The page the person signs in on, or nil when the node is signed in already.
  static func signInPage() throws -> URL? {
    let deadline = Date().addingTimeInterval(pageWithin)
    var snapshot = try TailnetCore.watch(after: 0, timeout: 0)
    var asked = false

    while true {
      switch snapshot.status {
      case .running, .needsApproval:
        return nil
      case .needsLogin(let page?):
        return page
      case .failed(let message):
        throw TailnetError(message)
      case .needsLogin(nil), .stopped:
        if !asked {
          try TailnetCore.login()
          asked = true
        }
      case .starting:
        break
      }

      let remaining = deadline.timeIntervalSinceNow

      guard remaining > 0 else {
        throw TailnetError("Tailscale didn\u{2019}t answer. Check this device\u{2019}s connection and try again.")
      }
      snapshot = try TailnetCore.watch(after: snapshot.generation, timeout: remaining)
    }
  }
}
