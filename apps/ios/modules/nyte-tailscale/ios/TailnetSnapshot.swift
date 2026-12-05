import Foundation

/// A status with the generation it was read at. A later status has a higher generation.
struct TailnetSnapshot: Decodable {
  let generation: UInt64
  let status: TailnetStatus
}
