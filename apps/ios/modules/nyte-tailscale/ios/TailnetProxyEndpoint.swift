import Foundation

struct TailnetProxyEndpoint: Decodable, Equatable, Sendable {
  let host: String
  let port: UInt16
  let username: String
  let password: String
}
