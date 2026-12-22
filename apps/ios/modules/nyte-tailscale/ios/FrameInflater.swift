import Compression
import Foundation

final class FrameInflater {
  static let tag: UInt8 = 0x0A

  private static let chunk = 64 << 10

  private let stream = UnsafeMutablePointer<compression_stream>.allocate(capacity: 1)
  private let buffer = UnsafeMutablePointer<UInt8>.allocate(capacity: chunk)
  private let initialized: Bool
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
