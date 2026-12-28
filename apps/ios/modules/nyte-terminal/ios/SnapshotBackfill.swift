import Foundation
import GhosttyVt

final class SnapshotBackfill {
  private var decoder: GhosttySnapshotDecoder?
  private let size: Int
  private var pending: Data
  private var start = 0
  private var previous: Int
  private var received: Int

  private init(screen: Data, size: Int) {
    self.size = size
    pending = Data(screen)
    previous = screen.count
    received = screen.count
  }

  deinit {
    if let decoder { ghostty_snapshot_decoder_free(decoder) }
  }

  static func restore(_ screen: Data, size: Int) -> (SnapshotBackfill, GhosttyTerminal)? {
    let backfill = SnapshotBackfill(screen: screen, size: size)
    let reader = GhosttyReader(
      read: { userdata, buffer, capacity, read in
        guard let userdata, let buffer, let read else { return false }
        read.pointee = Unmanaged<SnapshotBackfill>.fromOpaque(userdata).takeUnretainedValue()
          .take(into: buffer, capacity: capacity)
        return true
      },
      userdata: Unmanaged.passUnretained(backfill).toOpaque())

    var decoder: GhosttySnapshotDecoder?
    guard ghostty_snapshot_decoder_new(nil, &decoder, reader) == GHOSTTY_SUCCESS, let decoder else { return nil }
    backfill.decoder = decoder

    var terminal: GhosttyTerminal?
    guard ghostty_snapshot_decoder_ready(decoder, &terminal) == GHOSTTY_SUCCESS, let terminal else { return nil }
    backfill.advance()
    return (backfill, terminal)
  }

  func add(_ bytes: Data) {
    guard decoder != nil else { return }
    if start > 0 {
      pending.removeSubrange(pending.startIndex..<pending.startIndex + start)
      start = 0
    }
    pending.append(bytes)
    previous = received
    received += bytes.count
    advance()
  }

  private func advance() {
    guard let decoder else { return }
    let complete = received == size
    while complete || offset(decoder) < previous {
      if ghostty_snapshot_decoder_next(decoder) == GHOSTTY_SUCCESS { continue }
      ghostty_snapshot_decoder_free(decoder)
      self.decoder = nil
      pending = Data()
      start = 0
      return
    }
  }

  private func offset(_ decoder: GhosttySnapshotDecoder) -> Int {
    var value = 0
    ghostty_snapshot_decoder_get(decoder, GHOSTTY_SNAPSHOT_DECODER_DATA_SOURCE_OFFSET, &value)
    return value
  }

  private func take(into buffer: UnsafeMutablePointer<UInt8>, capacity: Int) -> Int {
    let count = min(capacity, pending.count - start)
    let from = pending.startIndex + start
    pending.copyBytes(to: buffer, from: from..<from + count)
    start += count
    return count
  }
}
