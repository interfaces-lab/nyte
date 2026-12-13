import Foundation

/// One WebSocket to a host on the tailnet, dialled through the node's proxy.
///
/// It opens as soon as it is made. Everything it learns arrives through `handler`, in order, on
/// the socket's own queue, and the last event is always `closed`. TLS, certificate checks and
/// framing are URLSession's, end to end with the host: the proxy only carries the bytes.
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

  private let queue: DispatchQueue
  private let handler: @Sendable (Event) -> Void

  // Touched only on `queue`.
  private var task: URLSessionWebSocketTask?
  private var opened = false
  private var closing: (code: Int, reason: String)?
  /// The first receive or send failure, reported if nothing better explains the end.
  private var failure: Error?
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
        guard let self, let error else {
          return
        }
        self.queue.async { self.fail(error) }
      }
    }
  }

  func close(code: Int, reason: String) {
    queue.async {
      guard !self.ended else {
        return
      }

      guard let task = self.task else {
        self.end(code: code, reason: reason)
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
        case .failure(let error):
          self.fail(error)
        }
      }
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

  /// The peer's close frame, or the echo of this side's.
  func handleClose(code: Int, reason: String) {
    queue.async {
      self.end(code: code, reason: reason)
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

      if let task = self.task, task.closeCode != .invalid {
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
