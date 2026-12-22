import Foundation

enum TailnetStatus: Equatable {
  case stopped
  case starting
  case needsLogin(authURL: URL?)
  case needsApproval
  case running(name: String, tailnet: String, login: String)
  case failed(message: String)

  var isSignedIn: Bool {
    switch self {
    case .running, .needsApproval:
      return true
    case .stopped, .starting, .needsLogin, .failed:
      return false
    }
  }
}
