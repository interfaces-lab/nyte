import Network

extension NWPath {
  var interfaceFingerprint: String {
    availableInterfaces
      .filter { $0.type != .other }
      .map { "\(Self.label($0.type)):\($0.name)" }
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
