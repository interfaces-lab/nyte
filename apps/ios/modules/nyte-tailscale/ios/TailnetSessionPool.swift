import Foundation

/// Shares one `URLSession` per loopback proxy endpoint so WebSockets and HTTP transfers reuse TLS
/// session tickets instead of negotiating a fresh session and `OperationQueue` on every dial.
///
/// A dial that fails before it opens, and every wake, retires the session in use: the next dial
/// gets a new one with fresh connections, and tasks already on the old one run to their end.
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
    let (session, retired) = sessionLocked(endpoint)
    let task = session.webSocketTask(with: url, protocols: subprotocol.map { [$0] } ?? [])
    sockets.setObject(owner, forKey: task)
    lock.unlock()

    retired?.finishTasksAndInvalidate()
    return task
  }

  /// Makes an HTTP task on the shared session. `make` runs under the pool's lock, so a session
  /// retired by a new endpoint can't be invalidated before the task is on it.
  func makeTask<Task: URLSessionTask>(
    endpoint: TailnetProxyEndpoint,
    _ make: (URLSession) -> Task
  ) -> Task {
    lock.lock()
    let (session, retired) = sessionLocked(endpoint)
    let task = make(session)
    lock.unlock()

    retired?.finishTasksAndInvalidate()
    return task
  }

  /// The session for `endpoint`, and the one it replaced, if any. Runs under `lock`.
  private func sessionLocked(_ endpoint: TailnetProxyEndpoint) -> (URLSession, retired: URLSession?) {
    if activeEndpoint == endpoint, let existing = activeSession {
      return (existing, nil)
    }
    let retired = activeSession
    let created = URLSession(
      configuration: .tailnet(endpoint),
      delegate: self,
      delegateQueue: delegateQueue
    )
    activeEndpoint = endpoint
    activeSession = created
    return (created, retired)
  }

  /// Retires `session` if it is still the one in use. A session that already gave way stays
  /// retired, so failures that land together don't retire its replacement.
  func retire(_ session: URLSession) {
    lock.lock()
    guard activeSession === session else {
      lock.unlock()
      return
    }
    activeSession = nil
    activeEndpoint = nil
    lock.unlock()

    session.finishTasksAndInvalidate()
  }

  /// Retires the session in use, if any.
  func retireCurrent() {
    lock.lock()
    let retired = activeSession
    activeSession = nil
    activeEndpoint = nil
    lock.unlock()

    retired?.finishTasksAndInvalidate()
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
    owner(for: task)?.handleComplete(error: error, session: session)
  }
}
