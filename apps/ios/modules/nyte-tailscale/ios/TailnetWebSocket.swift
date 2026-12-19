import Foundation

/// One WebSocket to a host on the tailnet, dialled through the node's proxy.
///
/// It opens as soon as it is made. Everything it learns arrives through `handler`, in order, on
/// the socket's own queue, and the last event is always `closed`. TLS, certificate checks and
/// framing are URLSession's, end to end with the host: the proxy only carries the bytes.
///
/// A socket made with `inflates` asked its host for deflated messages, with `deflate=1` in its URL.
/// It inflates each deflated message with its `FrameInflater`, in order, before `handler` sees it,
/// so `bytes` is always the message the host meant, and closes with 1002 on one it can't inflate.
///
/// A failed receive or send only records why. The task's completion, its last delegate event,
/// decides how the socket ended, so a receive failure that races the peer's close frame can't
/// hide the peer's code.
final class TailnetWebSocket: @unchecked Sendable {
  enum Event: Sendable {
    case opened
    case text(String)
    case bytes(Data)
    /// The socket ended. `code` and `reason` are the peer's close frame, or what this side closed
    /// with. Without either, `code` is 1006 and `reason` is the error that ended it, as
    /// `Error.closeReason` words it.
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

  /// Set when the socket asked for deflated messages. Touched only on `queue`.
  private let inflater: FrameInflater?

  private let queue: DispatchQueue
  private let handler: @Sendable (Event) -> Void

  // Touched only on `queue`.
  private var task: URLSessionWebSocketTask?
  private var opened = false
  private var closing: (code: Int, reason: String)?
  /// The peer's close frame. `handleComplete` reports it after the messages that came before it
  /// have drained through `receive`.
  private var peerClose: (code: Int, reason: String)?
  /// The first receive or send failure, reported if nothing better explains the end.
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

  /// Sends a close frame, or ends at once when there is no task yet. Runs on `queue`.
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

  /// The close code to send for `code`. A code RFC 6455 lets an endpoint send passes through,
  /// including application codes from 3000 to 4999 such as 4012. Any other code becomes
  /// `.normalClosure` (1000).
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

  /// Truncates `reason` to at most `maxCloseReasonBytes` bytes on a UTF-8 scalar boundary.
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

  /// The message the host meant by `bytes`: inflated when this socket asked for deflated messages and
  /// `bytes` is one, else as it arrived. `nil` when it can't be inflated. Runs on `queue`.
  private func original(of bytes: Data) -> Data? {
    guard let inflater, bytes.first == FrameInflater.tag else {
      return bytes
    }

    return inflater.inflate(bytes, limit: Self.largestMessage)
  }

  /// Runs on `queue`.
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

  /// Keeps the first failure and ends the task unless this side is closing it, so its completion
  /// follows and ends the socket. Runs on `queue`.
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

  /// Reports the end once, and releases the task registration. Runs on `queue`.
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

  /// Keeps the peer's close frame, or the echo of this side's, without cancelling the task.
  /// Messages that arrived before the close frame still drain through `receive`, and
  /// `handleComplete` ends the socket with this code and reason.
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

  /// The task's last event. A socket that never opened leaves its session behind, so the next
  /// dial starts on fresh connections.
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
