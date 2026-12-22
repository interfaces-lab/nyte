import Foundation
import Network

extension URLSessionConfiguration {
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
    // URLSession fails a WebSocket task that hears nothing for this long. The connection's own
    // heartbeat decides when a quiet socket is dead, so this only has to outlast it.
    configuration.timeoutIntervalForRequest = 120

    return configuration
  }
}
