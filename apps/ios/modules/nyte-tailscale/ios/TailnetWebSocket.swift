import Foundation

final class TailnetWebSocket: @unchecked Sendable {
  enum Event: Sendable {
    case opened
    case text(String)
    case bytes(Data)
    case closed(code: Int, reason: String)
  }

  /// The largest message the host may send. URLSession's own limit of 1 MiB is below what a
  /// host sends on a data lane.
  private static let largestMessage = 64 << 20

  private static let abnormalClosure = 1006

  private static let protocolError = 1002

  /// RFC 6455 §5.5 caps a control frame payload at 125 bytes: 2 for the status code and 123 for
  /// the UTF-8 reason.
  private static let maxCloseReasonBytes = 123

  private let inflater: FrameInflater?

  private let queue: DispatchQueue
  private let handler: @Sendable (Event) -> Void

  private var task: URLSessionWebSocketTask?
  private var opened = false
  private var closing: (code: Int, reason: String)?
  private var peerClose: (code: Int, reason: String)?
  private var failure: Error?
  private var ended = false

  init(url: URL, subprotocol: String?, inflates: Bool, handler: @escaping @Sendable (Event) -> Void) {
    self.queue = DispatchQueue(label: "dev.nyte.tailscale.socket")
    self.inflater = inflates ? FrameInflater() : nil
    self.handler = handler

    queue.async { self.open(url, subprotocol) }
  }

  func send(_ message: URLSessionWebSocketTask.Message) {
    queue.async { self.write(message) }
  }

  func close(code: Int, reason: String) {
    queue.async { self.shut(code: code, reason: reason) }
  }

  private func shut(code: Int, reason: String) {
    guard !ended else {
      return
    }

    guard let task else {
      end(code: code, reason: reason)
      return
    }
    let closeCode = Self.wireCloseCode(code)
    let reasonBytes = Self.clampedCloseReason(reason)
    let clampedReason = String(decoding: reasonBytes, as: UTF8.self)
    closing = (closeCode.rawValue, clampedReason)
    task.cancel(with: closeCode, reason: reasonBytes)
  }

  private static func wireCloseCode(_ code: Int) -> URLSessionWebSocketTask.CloseCode {
    let valid: Int
    switch code {
    case 1000...1003, 1007...1014, 3000...4999:
      valid = code
    default:
      valid = URLSessionWebSocketTask.CloseCode.normalClosure.rawValue
    }
    return URLSessionWebSocketTask.CloseCode(rawValue: valid)
      ?? unsafeBitCast(valid, to: URLSessionWebSocketTask.CloseCode.self)
  }

  private static func clampedCloseReason(_ reason: String) -> Data {
    let utf8 = reason.utf8
    if utf8.count <= maxCloseReasonBytes {
      return Data(utf8)
    }
    var end = utf8.index(utf8.startIndex, offsetBy: maxCloseReasonBytes)
    while end > utf8.startIndex, (utf8[end] & 0xC0) == 0x80 {
      end = utf8.index(before: end)
    }
    return Data(utf8[..<end])
  }

  private func open(_ url: URL, _ subprotocol: String?) {
    guard !ended else {
      return
    }

    let endpoint: TailnetProxyEndpoint
    do {
      endpoint = try TailnetCore.proxy()
    } catch {
      end(code: Self.abnormalClosure, reason: error.closeReason)
      return
    }

    let task = TailnetSessionPool.shared.makeTask(
      endpoint: endpoint,
      url: url,
      subprotocol: subprotocol,
      owner: self
    )
    task.maximumMessageSize = Self.largestMessage
    self.task = task
    task.resume()
    receive(from: task)
  }

  private func receive(from task: URLSessionWebSocketTask) {
    task.receive { [weak self] result in
      guard let self else {
        return
      }
      self.queue.async {
        guard !self.ended else {
          return
        }
        switch result {
        case .success(.string(let text)):
          self.handler(.text(text))
        case .success(.data(let bytes)):
          guard let message = self.original(of: bytes) else {
            self.shut(code: Self.protocolError, reason: "The server sent a frame this app can't inflate.")
            return
          }
          self.handler(.bytes(message))
        case .success:
          break
        case .failure(let error):
          self.fail(error)
          return
        }
        self.receive(from: task)
      }
    }
  }

  private func original(of bytes: Data) -> Data? {
    guard let inflater, bytes.first == FrameInflater.tag else {
      return bytes
    }

    return inflater.inflate(bytes, limit: Self.largestMessage)
  }

  private func write(_ message: URLSessionWebSocketTask.Message) {
    guard !ended, let task else {
      return
    }
    task.send(message) { [weak self] error in
      guard let self, let error else {
        return
      }
      self.queue.async { self.fail(error) }
    }
  }

  private func fail(_ error: Error) {
    guard !ended else {
      return
    }
    if failure == nil {
      failure = error
    }
    if closing == nil {
      task?.cancel()
    }
  }

  private func end(code: Int, reason: String) {
    guard !ended else {
      return
    }
    ended = true
    if let task {
      TailnetSessionPool.shared.unregister(task)
      task.cancel()
    }
    task = nil
    handler(.closed(code: code, reason: reason))
  }

  func handleOpen() {
    queue.async {
      guard !self.ended else {
        return
      }
      self.opened = true
      self.handler(.opened)
    }
  }

  func handleClose(code: Int, reason: String) {
    queue.async {
      guard !self.ended else {
        return
      }
      if self.peerClose == nil {
        self.peerClose = (code, reason)
      }
    }
  }

  func handleComplete(error: Error?, session: URLSession) {
    queue.async {
      guard !self.ended else {
        return
      }
      if !self.opened, self.closing == nil {
        TailnetSessionPool.shared.retire(session)
      }

      if let peerClose = self.peerClose {
        self.end(code: peerClose.code, reason: peerClose.reason)
      } else if let task = self.task, task.closeCode != .invalid {
        let reason = task.closeReason.flatMap { String(data: $0, encoding: .utf8) } ?? ""
        self.end(code: task.closeCode.rawValue, reason: reason)
      } else if let closing = self.closing {
        self.end(code: closing.code, reason: closing.reason)
      } else {
        let reason = (self.failure ?? error)?.closeReason ?? "The connection ended without a close frame."
        self.end(code: Self.abnormalClosure, reason: reason)
      }
    }
  }
}
