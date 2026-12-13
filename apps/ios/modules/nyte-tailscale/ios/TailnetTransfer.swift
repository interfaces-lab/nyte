import ExpoModulesCore
import Foundation
import UniformTypeIdentifiers

/// One HTTP request to a host on the tailnet, dialled through the node's proxy, as JavaScript
/// holds it. A transfer runs once: `fetch` keeps both bodies in memory, `upload` sends a local
/// file, and `download` writes the answer to a file. Each resolves with the status whatever it is;
/// JavaScript decides what a refusal means. Releasing the object cancels what it is running.
///
/// The caller is identified by the node itself: a host's tailnet gate looks up who is dialling and
/// treats a paired device as the owner, so a request carries no token of its own.
final class TailnetTransfer: SharedObject, @unchecked Sendable {
  /// How often `progress` is reported at most, besides the last report.
  private static let reportEvery: TimeInterval = 0.05

  private let lock = NSLock()
  // Touched under `lock`.
  private var task: URLSessionTask?
  private var session: URLSession?
  private var started = false
  private var cancelled = false
  private var watching: NSKeyValueObservation?
  private var reported = Date.distantPast

  func fetch(url: URL, method: String, headers: [String: String], body: Data?, promise: Promise) {
    var request = Self.request(url, method, headers)
    request.httpBody = body

    run(promise, watch: nil) { session in
      session.dataTask(with: request) { data, response, error in
        self.finish(promise, response, error) { Self.answer(response, data ?? Data()) }
      }
    }
  }

  func upload(url: URL, method: String, headers: [String: String], file: URL, promise: Promise) {
    guard file.isFileURL, Self.isFile(file) else {
      promise.reject(TailnetError("There's no file at \(file.absoluteString) to upload."))
      return
    }
    let request = Self.request(url, method, headers)

    run(promise, watch: \.countOfBytesSent) { session in
      session.uploadTask(with: request, fromFile: file) { data, response, error in
        self.finish(promise, response, error) { Self.answer(response, data ?? Data()) }
      }
    }
  }

  /// Writes a successful answer to `destination`, replacing a file there, or to a new file in the
  /// app's caches when there is none. Any other answer comes back in memory as `body`.
  func download(url: URL, headers: [String: String], destination: URL?, promise: Promise) {
    if let destination, !destination.isFileURL {
      promise.reject(TailnetError("\(destination.absoluteString) isn't a file to download to."))
      return
    }
    let request = Self.request(url, "GET", headers)

    run(promise, watch: \.countOfBytesReceived) { session in
      session.downloadTask(with: request) { location, response, error in
        // The system deletes `location` when this returns, so the file moves before that.
        self.finish(promise, response, error) {
          guard let location else {
            throw TailnetError("The download ended without a file.")
          }
          guard let status = (response as? HTTPURLResponse)?.statusCode, (200..<300).contains(status) else {
            return Self.answer(response, try Data(contentsOf: location))
          }
          let saved = try Self.keep(location, at: destination ?? Self.cached(url, response))
          var answer = Self.answer(response, nil)
          answer["uri"] = saved.absoluteString
          return answer
        }
      }
    }
  }

  func cancel() {
    lock.lock()
    cancelled = true
    let running = task
    lock.unlock()

    running?.cancel()
  }

  override func sharedObjectDidRelease() {
    cancel()
  }

  private func run(
    _ promise: Promise,
    watch progress: KeyPath<URLSessionTask, Int64>?,
    make: (URLSession) -> URLSessionTask
  ) {
    guard let endpoint = try? TailnetCore.proxy() else {
      promise.reject(TailnetError("Nyte's own device isn't on the tailnet yet."))
      return
    }

    lock.lock()
    guard !started, !cancelled else {
      let reason = cancelled ? "The request was cancelled." : "A transfer runs once; make another."
      lock.unlock()
      promise.reject(TailnetError(reason))
      return
    }
    started = true
    var used: URLSession?
    let made = TailnetSessionPool.shared.makeTask(endpoint: endpoint) { session in
      used = session
      return make(session)
    }
    task = made
    session = used
    if let progress {
      watching = made.observe(progress, options: [.new]) { [weak self] task, _ in
        self?.report(task, progress)
      }
    }
    lock.unlock()

    made.resume()
  }

  private func report(_ task: URLSessionTask, _ progress: KeyPath<URLSessionTask, Int64>) {
    let sending = progress == \URLSessionTask.countOfBytesSent
    let bytes = task[keyPath: progress]
    let total = sending ? task.countOfBytesExpectedToSend : task.countOfBytesExpectedToReceive
    let now = Date()

    lock.lock()
    guard self.task != nil, bytes == total || now.timeIntervalSince(reported) >= Self.reportEvery else {
      lock.unlock()
      return
    }
    reported = now
    lock.unlock()

    emit(event: "progress", payload: ["bytes": bytes, "total": total > 0 ? total : -1])
  }

  /// Settles the promise once the task ended, then lets the task go. A request that failed before
  /// any answer leaves its session behind, so the next dial starts on fresh connections.
  private func finish(
    _ promise: Promise,
    _ response: URLResponse?,
    _ error: Error?,
    _ answer: () throws -> [String: Any]
  ) {
    lock.lock()
    let wasCancelled = cancelled
    let used = session
    watching?.invalidate()
    watching = nil
    task = nil
    session = nil
    lock.unlock()

    if let error {
      let isCancelled = wasCancelled || (error as? URLError)?.code == .cancelled
      if !isCancelled, response == nil, let used {
        TailnetSessionPool.shared.retire(used)
      }
      promise.reject(TailnetError(isCancelled ? "The request was cancelled." : error.localizedDescription))
      return
    }
    guard response is HTTPURLResponse else {
      promise.reject(TailnetError("The host didn't answer over HTTP."))
      return
    }
    do {
      promise.resolve(try answer())
    } catch {
      promise.reject(TailnetError(error.localizedDescription))
    }
  }

  private static func request(_ url: URL, _ method: String, _ headers: [String: String]) -> URLRequest {
    var request = URLRequest(url: url)
    request.httpMethod = method
    for (name, value) in headers {
      request.setValue(value, forHTTPHeaderField: name)
    }
    return request
  }

  private static func answer(_ response: URLResponse?, _ body: Data?) -> [String: Any] {
    let http = response as? HTTPURLResponse
    var headers: [String: String] = [:]
    for (name, value) in http?.allHeaderFields ?? [:] {
      if let name = name as? String, let value = value as? String {
        headers[name.lowercased()] = value
      }
    }
    var answer: [String: Any] = ["status": http?.statusCode ?? 0, "headers": headers]
    if let body {
      answer["body"] = body
    }
    return answer
  }

  private static func isFile(_ url: URL) -> Bool {
    var folder: ObjCBool = false
    return FileManager.default.fileExists(atPath: url.path, isDirectory: &folder) && !folder.boolValue
  }

  private static func keep(_ location: URL, at destination: URL) throws -> URL {
    let files = FileManager.default
    try files.createDirectory(at: destination.deletingLastPathComponent(), withIntermediateDirectories: true)
    if files.fileExists(atPath: destination.path) {
      try files.removeItem(at: destination)
    }
    try files.moveItem(at: location, to: destination)
    return destination
  }

  /// A new file under the caches' `tailnet` folder, with the extension of the answer's name or
  /// media type, so image and Quick Look views can tell its type.
  private static func cached(_ url: URL, _ response: URLResponse?) -> URL {
    let folder = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
      .appendingPathComponent("tailnet", isDirectory: true)
    let named = response?.suggestedFilename.map { ($0 as NSString).pathExtension } ?? ""
    let typed = response?.mimeType.flatMap { UTType(mimeType: $0)?.preferredFilenameExtension }
    let ext = [named, typed ?? "", url.pathExtension].first { !$0.isEmpty } ?? ""
    let name = UUID().uuidString.lowercased()

    return folder.appendingPathComponent(ext.isEmpty ? name : "\(name).\(ext)")
  }
}
