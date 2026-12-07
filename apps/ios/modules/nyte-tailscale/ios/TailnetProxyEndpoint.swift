import Foundation

/// The loopback SOCKS5 proxy onto the tailnet, and the credential it asks every connection for.
struct TailnetProxyEndpoint: Decodable, Equatable, Sendable {
  let host: String
  let port: UInt16
  let username: String
  let password: String
}
