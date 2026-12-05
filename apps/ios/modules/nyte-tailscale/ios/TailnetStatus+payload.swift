import Foundation

extension TailnetStatus {
  /// The status as JavaScript reads it: a `state`, and the fields that state has.
  var payload: [String: Any] {
    switch self {
    case .stopped:
      return ["state": "stopped"]
    case .starting:
      return ["state": "starting"]
    case .needsLogin(let authURL?):
      return ["state": "needsLogin", "authURL": authURL.absoluteString]
    case .needsLogin(nil):
      return ["state": "needsLogin"]
    case .needsApproval:
      return ["state": "needsApproval"]
    case .running(let name, let tailnet, let login):
      return ["state": "running", "name": name, "tailnet": tailnet, "login": login]
    case .failed(let message):
      return ["state": "error", "message": message]
    }
  }
}
