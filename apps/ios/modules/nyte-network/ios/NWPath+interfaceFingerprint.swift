import Network

extension NWPath {
  /// The interfaces this path can use as one stable string: each one's type and name, sorted and
  /// joined, such as `cellular:pdp_ip0,wifi:en0`. It changes when the phone moves between Wi-Fi and
  /// cellular, and stays the same when the system repeats a path. Tunnels (`other`, such as the
  /// `utun` of a VPN or iCloud Private Relay) come and go without the phone moving, so they are
  /// left out.
  var interfaceFingerprint: String {
    availableInterfaces
      .filter { $0.type != .other }
      .map { "\(Self.label($0.type)):\($0.name)" }
      .sorted()
      .joined(separator: ",")
  }

  private static func label(_ type: NWInterface.InterfaceType) -> String {
    switch type {
    case .wifi:
      return "wifi"
    case .cellular:
      return "cellular"
    case .wiredEthernet:
      return "wired"
    case .loopback:
      return "loopback"
    case .other:
      return "other"
    @unknown default:
      return "unknown"
    }
  }
}
