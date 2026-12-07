import Foundation

/// One WebSocket to a host on the tailnet, dialled through the node's proxy.
///
/// It opens as soon as it is made. Everything it learns arrives through `handler`, in order, on
/// the socket's own queue, and the last event is always `closed`. TLS, certificate checks and
/// framing are URLSession's, end to end with the host: the proxy only carries the bytes.
final class TailnetWebSocket: @unchecked Sendable {
  enum Event: Sendable {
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
  private var task: URLSessionWebSocketTask?
  private var closing: (code: Int, reason: String)?
  private var ended = false

  init(url: URL, subprotocol: String?, handler: @escaping @Sendable (Event) -> Void) {
    self.queue = DispatchQueue(label: "dev.nyte.tailscale.socket")
    self.handler = handler

    queue.async { self.open(url, subprotocol) }
  }

  func send(_ message: URLSessionWebSocketTask.Message) {
    queue.async {
      guard !self.ended, let task = self.task else {
        return
      }
      task.send(message) { [weak self] error in
        guard let self, error != nil else {
          return
        }
        self.queue.async {
          self.end(code: self.closing?.code ?? Self.abnormalClosure, reason: self.closing?.reason ?? "")
        }
      }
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
        case .success(let message):
          switch message {
          case .string(let text):
            self.handler(.text(text))
          case .data(let bytes):
            self.handler(.bytes(bytes))
          @unknown default:
            break
          }
          self.receive(from: task)
        case .failure:
          self.end(code: self.closing?.code ?? Self.abnormalClosure, reason: self.closing?.reason ?? "")
        }
      }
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
      self.handler(.opened)
    }
  }

  func handleClose(code: Int, reason: String) {
    queue.async {
      self.end(code: code, reason: reason)
    }
  }

  func handleComplete() {
    queue.async {
      self.end(code: self.closing?.code ?? Self.abnormalClosure, reason: self.closing?.reason ?? "")
    }
  }
}
