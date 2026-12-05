import Foundation

/// This phone's node on the tailnet, as the Go core reports it.
enum TailnetStatus: Equatable {
  case stopped
  case starting
  /// The node waits for a sign-in. `authURL` is its sign-in page, once the coordination server has given one.
  case needsLogin(authURL: URL?)
  /// The person signed in, and a tailnet admin has yet to approve the device.
  case needsApproval
  case running(name: String, tailnet: String, login: String)
  case failed(message: String)

  /// Whether the person has finished signing in, so a sign-in page has nothing left to do.
  var isSignedIn: Bool {
    switch self {
    case .running, .needsApproval:
      return true
    case .stopped, .starting, .needsLogin, .failed:
      return false
    }
  }
}
