import Foundation

/// One WebSocket to a host on the tailnet, dialled through the node's proxy.
///
/// It opens as soon as it is made. Everything it learns arrives through `handler`, in order, on
/// the socket's own queue, and the last event is always `closed`. TLS, certificate checks and
/// framing are URLSession's, end to end with the host: the proxy only carries the bytes.
final class TailnetWebSocket: NSObject, URLSessionWebSocketDelegate, @unchecked Sendable {
  enum Event {
    case opened
    case text(String)
    case bytes(Data)
    /// The socket ended. `code` is the peer's close code, the code this side closed with, or 1006
    /// when the connection ended without either.
    case closed(code: Int, reason: String)
  }

  /// The largest message the host may send. URLSession's own limit of 1 MiB is below what a
  /// host sends on a data lane.
  private static let largestMessage = 64 << 20

  private static let abnormalClosure = 1006

  private let queue: DispatchQueue
  private let handler: @Sendable (Event) -> Void

  // Touched only on `queue`.
  private var session: URLSession?
  private var task: URLSessionWebSocketTask?
  private var closing: (code: Int, reason: String)?
  private var ended = false

  init(url: URL, subprotocol: String?, handler: @escaping @Sendable (Event) -> Void) {
    self.queue = DispatchQueue(label: "dev.nyte.tailscale.socket")
    self.handler = handler
    super.init()

    queue.async { self.open(url, subprotocol) }
  }

  func send(_ message: URLSessionWebSocketTask.Message) {
    queue.async {
      // A send that fails is a socket that is closing, which `closed` reports.
      self.task?.send(message) { _ in }
    }
  }

  func close(code: Int, reason: String) {
    queue.async {
      guard !self.ended else {
        return
      }

      guard let task = self.task else {
        self.end(code: Self.abnormalClosure, reason: "")
        return
      }
      let closeCode = URLSessionWebSocketTask.CloseCode(rawValue: code) ?? .normalClosure
      self.closing = (code, reason)
      task.cancel(with: closeCode, reason: Data(reason.utf8))
    }
  }

  private func open(_ url: URL, _ subprotocol: String?) {
    guard !ended else {
      return
    }

    guard let endpoint = try? TailnetCore.proxy() else {
      end(code: Self.abnormalClosure, reason: "")
      return
    }
    let callbacks = OperationQueue()
    callbacks.underlyingQueue = queue
    callbacks.maxConcurrentOperationCount = 1

    let session = URLSession(configuration: .tailnet(endpoint), delegate: self, delegateQueue: callbacks)
    let task = session.webSocketTask(with: url, protocols: subprotocol.map { [$0] } ?? [])
    task.maximumMessageSize = Self.largestMessage
    self.session = session
    self.task = task
    task.resume()
    receive(from: task)
  }

  private func receive(from task: URLSessionWebSocketTask) {
    task.receive { [weak self] result in
      // A failed receive is a socket that ended, which the delegate reports with its close code.
      guard let self, !self.ended, case .success(let message) = result else {
        return
      }

      switch message {
      case .string(let text):
        self.handler(.text(text))
      case .data(let bytes):
        self.handler(.bytes(bytes))
      @unknown default:
        break
      }
      self.receive(from: task)
    }
  }

  /// Reports the end once, and lets the session go. Runs on `queue`.
  private func end(code: Int, reason: String) {
    guard !ended else {
      return
    }
    ended = true
    session?.invalidateAndCancel()
    session = nil
    task = nil
    handler(.closed(code: code, reason: reason))
  }

  // MARK: - URLSessionWebSocketDelegate, on `queue`

  func urlSession(
    _ session: URLSession,
    webSocketTask: URLSessionWebSocketTask,
    didOpenWithProtocol protocol: String?
  ) {
    guard !ended else {
      return
    }
    handler(.opened)
  }

  func urlSession(
    _ session: URLSession,
    webSocketTask: URLSessionWebSocketTask,
    didCloseWith closeCode: URLSessionWebSocketTask.CloseCode,
    reason: Data?
  ) {
    end(code: closeCode.rawValue, reason: reason.flatMap { String(data: $0, encoding: .utf8) } ?? "")
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    end(code: closing?.code ?? Self.abnormalClosure, reason: closing?.reason ?? "")
  }
}
