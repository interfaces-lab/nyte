import Foundation
import NyteTailscaleCore

/// The Go core's C functions as Swift calls. Each may block, so none is called on the main thread
/// except `status`, which only reads memory.
enum TailnetCore {
  private static let unreadable = "Tailscale sent a status Nyte can't read."

  /// Starts the node with the identity kept in `directory`, or without one. Returns at once.
  static func start(directory: URL, hostname: String, controlURL: String) throws {
    try check(NyteTailscaleStart(directory.path, hostname, controlURL))
  }

  /// Takes the node off the tailnet and waits until it has left. Its identity stays.
  static func stop() {
    NyteTailscaleStop()
  }

  /// Asks the coordination server for a sign-in page, which the status then carries.
  static func login() throws {
    try check(NyteTailscaleLogin())
  }

  static func logout() throws {
    try check(NyteTailscaleLogout())
  }

  /// Readies the node after iOS suspended the app: the proxy greets its listener and replaces it
  /// when iOS took it, and a running node rebinds its sockets and re-STUNs. Blocks until both are done.
  static func wake() throws {
    try check(NyteTailscaleWake())
  }

  /// The status now.
  static func status() -> TailnetStatus {
    (try? watch(after: 0, timeout: 0).status) ?? .failed(message: unreadable)
  }

  /// Waits up to `timeout` seconds for a status newer than generation `after`, and returns the status then.
  static func watch(after generation: UInt64, timeout: TimeInterval) throws -> TailnetSnapshot {
    let json = take(NyteTailscaleWatch(generation, Int32(timeout * 1000))) ?? ""

    guard let snapshot = try? JSONDecoder().decode(TailnetSnapshot.self, from: Data(json.utf8)) else {
      throw TailnetError(unreadable)
    }

    return snapshot
  }

  /// The loopback proxy onto the tailnet. Ask before each connection: iOS takes a suspended app's
  /// listener away, and the answer has a new port when it did. Throws at once while the node isn't
  /// running, since the proxy would refuse the dial.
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

  /// Reads a string the core allocated, and frees it.
  private static func take(_ text: UnsafeMutablePointer<CChar>?) -> String? {
    guard let text else {
      return nil
    }
    defer { free(text) }

    return String(cString: text)
  }
}
