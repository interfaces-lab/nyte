import Foundation

struct TailnetSnapshot: Decodable {
  let generation: UInt64
  let status: TailnetStatus
}
