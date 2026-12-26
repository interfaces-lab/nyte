import Foundation
import NyteTailscaleCore

enum TailnetCore {
  private static let unreadable = "Tailscale sent a status Nyte can't read."

  static func start(directory: URL, hostname: String, controlURL: String) throws {
    let state = try TailnetIdentity.load(from: directory) ?? ""

    try check(
      NyteTailscaleStart(directory.path, state, hostname, controlURL) { state in
        guard let state, (try? TailnetIdentity.save(String(cString: state))) != nil else {
          return 1
        }
        return 0
      }
    )
  }

  static func stop() {
    NyteTailscaleStop()
  }

  static func login() throws {
    try check(NyteTailscaleLogin())
  }

  static func logout() throws {
    try check(NyteTailscaleLogout())
  }

  static func wake(away: Duration) throws {
    try check(NyteTailscaleWake(Int64(away / .milliseconds(1))))
  }

  static func status() -> TailnetStatus {
    (try? watch(after: 0, timeout: 0).status) ?? .failed(message: unreadable)
  }

  static func watch(after generation: UInt64, timeout: TimeInterval) throws -> TailnetSnapshot {
    let json = take(NyteTailscaleWatch(generation, Int32(timeout * 1000))) ?? ""

    guard let snapshot = try? JSONDecoder().decode(TailnetSnapshot.self, from: Data(json.utf8)) else {
      throw TailnetError(unreadable)
    }

    return snapshot
  }

  static func proxy() throws -> TailnetProxyEndpoint {
    let json = Data((take(NyteTailscaleProxy()) ?? "").utf8)

    if let endpoint = try? JSONDecoder().decode(TailnetProxyEndpoint.self, from: json) {
      return endpoint
    }

    let failure = try? JSONDecoder().decode([String: String].self, from: json)

    throw TailnetError(failure?["error"] ?? "Nyte couldn't open its Tailscale connection.")
  }

  private static func check(_ failure: UnsafeMutablePointer<CChar>?) throws {
    if let message = take(failure) {
      throw TailnetError(message)
    }
  }

  private static func take(_ text: UnsafeMutablePointer<CChar>?) -> String? {
    guard let text else {
      return nil
    }
    defer { free(text) }

    return String(cString: text)
  }
}
