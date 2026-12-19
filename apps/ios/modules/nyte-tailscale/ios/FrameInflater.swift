import Compression
import Foundation

/// Inflates the binary messages a host deflates for a socket that asked with `deflate=1`.
///
/// The host keeps one raw DEFLATE stream (RFC 1951, no zlib or gzip header) for the whole
/// connection and never resets it, so each message is compressed against every message before
/// it. A deflated message is the byte `tag`, then what the host's compressor wrote for the
/// original message followed by a sync flush. A small message comes as it is: its first byte, a
/// message tag from 1 to 9, is never `tag`, and it never entered the stream.
///
/// Messages must be inflated in the order they arrived, all on one queue. Once one fails, the
/// stream is lost and every later one fails too, so the socket has to close.
final class FrameInflater {
  static let tag: UInt8 = 0x0A

  /// The output buffer each step of the decoder fills.
  private static let chunk = 64 << 10

  private let stream = UnsafeMutablePointer<compression_stream>.allocate(capacity: 1)
  private let buffer = UnsafeMutablePointer<UInt8>.allocate(capacity: chunk)
  /// Whether `compression_stream_init` succeeded, so `deinit` knows to destroy the stream.
  private let initialized: Bool
  /// Whether the stream can inflate more messages. It turns false for good after any failure.
  private var usable: Bool

  init() {
    let ok =
      compression_stream_init(stream, COMPRESSION_STREAM_DECODE, COMPRESSION_ZLIB)
      == COMPRESSION_STATUS_OK
    initialized = ok
    usable = ok
  }

  deinit {
    if initialized {
      compression_stream_destroy(stream)
    }
    stream.deallocate()
    buffer.deallocate()
  }

  /// The original message of a `frame` that starts with `tag`, or `nil` when the stream is corrupt,
  /// the frame is cut short or empty, or it inflates past `limit` bytes. Inflating stops at the limit, so a
  /// small frame can't make it allocate more.
  func inflate(_ frame: Data, limit: Int) -> Data? {
    guard usable else {
      return nil
    }

    let original = frame.withUnsafeBytes { (bytes: UnsafeRawBufferPointer) -> Data? in
      guard let start = bytes.bindMemory(to: UInt8.self).baseAddress, bytes.count > 1 else {
        return nil
      }
      stream.pointee.src_ptr = start + 1
      stream.pointee.src_size = bytes.count - 1

      var original = Data()

      while true {
        let pending = stream.pointee.src_size
        stream.pointee.dst_ptr = buffer
        stream.pointee.dst_size = Self.chunk

        // No FINALIZE: the host's stream never ends, and the sync flush that closes each message
        // lets the decoder give back all of it.
        let status = compression_stream_process(stream, 0)
        let produced = Self.chunk - stream.pointee.dst_size

        guard status == COMPRESSION_STATUS_OK, produced <= limit - original.count else {
          return nil
        }
        original.append(buffer, count: produced)

        if stream.pointee.src_size == 0, produced < Self.chunk {
          return original.isEmpty ? nil : original
        }
        if produced == 0, stream.pointee.src_size == pending {
          return nil
        }
      }
    }

    if original == nil {
      usable = false
    }
    return original
  }
}
