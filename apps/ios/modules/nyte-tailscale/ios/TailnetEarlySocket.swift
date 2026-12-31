import Foundation

/// A connection to the Mac that nobody listens to yet. It keeps what arrives, in order, for whoever does.
final class TailnetEarlySocket: @unchecked Sendable {
  typealias Handler = @Sendable (TailnetWebSocket.Event) -> Void

  private let lock = NSLock()
  private var kept: [TailnetWebSocket.Event] = []
  private var ended = false
  private var handler: Handler?
  private var socket: TailnetWebSocket?

  init(url: URL) {
    socket = TailnetWebSocket(url: url, subprotocol: nil, inflates: true) { [weak self] event in
      self?.receive(event)
    }
  }

  var hasEnded: Bool {
    lock.withLock { ended }
  }

  func close() {
    socket?.close(code: URLSessionWebSocketTask.CloseCode.goingAway.rawValue, reason: "")
  }

  /// Gives the handler everything kept so far and everything that follows.
  func hand(to handler: @escaping Handler) -> TailnetWebSocket? {
    lock.withLock {
      for event in kept {
        handler(event)
      }
      kept = []
      self.handler = handler
    }

    return socket
  }

  private func receive(_ event: TailnetWebSocket.Event) {
    lock.withLock {
      if case .closed = event {
        ended = true
      }
      if let handler {
        handler(event)
      } else {
        kept.append(event)
      }
    }
  }
}
