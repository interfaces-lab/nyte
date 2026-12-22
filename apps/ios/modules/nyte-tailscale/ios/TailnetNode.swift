import Foundation

enum TailnetNode {
  private static let pageWithin: TimeInterval = 20

  static func start(controlURL: String) throws {
    try TailnetCore.start(
      directory: TailnetStateDirectory.prepare(),
      hostname: TailnetHostname.current,
      controlURL: controlURL
    )
  }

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
