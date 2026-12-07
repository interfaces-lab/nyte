import Foundation

/// Shares one `URLSession` per loopback proxy endpoint so control and data WebSockets reuse TLS
/// session tickets instead of negotiating a fresh session and `OperationQueue` on every dial.
final class TailnetSessionPool: NSObject, URLSessionWebSocketDelegate, @unchecked Sendable {
  static let shared = TailnetSessionPool()

  private let lock = NSLock()
  private let delegateQueue: OperationQueue
  private var activeEndpoint: TailnetProxyEndpoint?
  private var activeSession: URLSession?
  private let sockets = NSMapTable<URLSessionTask, TailnetWebSocket>.weakToWeakObjects()

  private override init() {
    let queue = OperationQueue()
    queue.name = "dev.nyte.tailscale.pool"
    queue.maxConcurrentOperationCount = 1
    self.delegateQueue = queue
    super.init()
  }

  func makeTask(
    endpoint: TailnetProxyEndpoint,
    url: URL,
    subprotocol: String?,
    owner: TailnetWebSocket
  ) -> URLSessionWebSocketTask {
    lock.lock()
    let session: URLSession
    var retired: URLSession?
    if activeEndpoint == endpoint, let existing = activeSession {
      session = existing
    } else {
      retired = activeSession
      let created = URLSession(
        configuration: .tailnet(endpoint),
        delegate: self,
        delegateQueue: delegateQueue
      )
      activeEndpoint = endpoint
      activeSession = created
      session = created
    }
    let task = session.webSocketTask(with: url, protocols: subprotocol.map { [$0] } ?? [])
    sockets.setObject(owner, forKey: task)
    lock.unlock()

    retired?.finishTasksAndInvalidate()
    return task
  }

  func unregister(_ task: URLSessionWebSocketTask) {
    lock.lock()
    sockets.removeObject(forKey: task)
    lock.unlock()
  }

  private func owner(for task: URLSessionTask) -> TailnetWebSocket? {
    lock.lock()
    let found = sockets.object(forKey: task)
    lock.unlock()
    return found
  }

  func urlSession(
    _ session: URLSession,
    webSocketTask: URLSessionWebSocketTask,
    didOpenWithProtocol protocol: String?
  ) {
    owner(for: webSocketTask)?.handleOpen()
  }

  func urlSession(
    _ session: URLSession,
    webSocketTask: URLSessionWebSocketTask,
    didCloseWith closeCode: URLSessionWebSocketTask.CloseCode,
    reason: Data?
  ) {
    let text = reason.flatMap { String(data: $0, encoding: .utf8) } ?? ""
    owner(for: webSocketTask)?.handleClose(code: closeCode.rawValue, reason: text)
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    owner(for: task)?.handleComplete()
  }
}
