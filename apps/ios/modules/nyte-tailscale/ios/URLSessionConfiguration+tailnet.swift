import Foundation
import Network

extension URLSessionConfiguration {
  /// A session whose every connection goes through the node's proxy, and nowhere else: it never
  /// falls back to the phone's own network, and it keeps no cookies, cache or credentials.
  static func tailnet(_ endpoint: TailnetProxyEndpoint) -> URLSessionConfiguration {
    let address = NWEndpoint.hostPort(
      host: NWEndpoint.Host(endpoint.host),
      port: NWEndpoint.Port(rawValue: endpoint.port) ?? .any
    )
    var proxy = ProxyConfiguration(socksv5Proxy: address)
    proxy.applyCredential(username: endpoint.username, password: endpoint.password)
    proxy.allowFailover = false

    let configuration = URLSessionConfiguration.ephemeral
    configuration.proxyConfigurations = [proxy]
    configuration.waitsForConnectivity = false
    configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
    configuration.timeoutIntervalForRequest = 30

    return configuration
  }
}
