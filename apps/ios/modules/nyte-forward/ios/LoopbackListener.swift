import ExpoModulesCore
import Foundation
import Network

/// One port on this phone's loopback, on 127.0.0.1 only: Network.framework won't share a port
/// between 127.0.0.1 and ::1 without address reuse, which would also let it bind over another
/// app's port. A browser that tries ::1 for `localhost` falls back to it. Each connection a
/// browser makes to it is reported as `connection` with an ID, and JavaScript moves its bytes
/// with `read`, `write` and `end` until it calls `close`. Nothing is read until JavaScript asks,
/// so a slow host holds the browser back instead of filling memory. Everything runs on `queue`.
final class LoopbackListener: SharedObject {
  private final class Link {
    let connection: NWConnection
    /// The browser sent its last byte. A receive after that fails instead of answering EOF again.
    var readEnded = false

    init(_ connection: NWConnection) {
      self.connection = connection
    }
  }

  private let queue = DispatchQueue(label: "dev.nyte.forward.listener")
  // Touched only on `queue`.
  private var listener: NWListener?
  private var links: [Int: Link] = [:]
  private var nextID = 1

  /// Listens on `port`, or a free port for 0, and resolves with the port. Rejects when it is
  /// taken, such as by another app, and may then be asked again.
  func listen(port: Int, promise: Promise) {
    queue.async {
      let parameters = NWParameters.tcp
      parameters.requiredLocalEndpoint = .hostPort(
        host: .ipv4(.loopback),
        port: NWEndpoint.Port(rawValue: UInt16(clamping: port)) ?? .any
      )

      let listener: NWListener
      do {
        listener = try NWListener(using: parameters)
      } catch {
        promise.reject("ERR_FORWARD_LISTEN", error.localizedDescription)
        return
      }

      listener.stateUpdateHandler = { [weak self, weak listener] state in
        guard let self, let listener else {
          return
        }
        switch state {
        case .ready:
          listener.stateUpdateHandler = nil
          self.listener = listener
          promise.resolve(Int(listener.port?.rawValue ?? 0))
        case .waiting(let error), .failed(let error):
          listener.stateUpdateHandler = nil
          listener.cancel()
          promise.reject("ERR_FORWARD_LISTEN", error.localizedDescription)
        default:
          break
        }
      }
      listener.newConnectionHandler = { [weak self] connection in
        self?.accept(connection)
      }
      listener.start(queue: self.queue)
    }
  }

  /// Resolves with the next bytes the browser sent on connection `id`, or null once it sent its last.
  func read(id: Int, promise: Promise) {
    queue.async {
      guard let link = self.links[id] else {
        promise.reject("ERR_FORWARD_CLOSED", "The connection is closed.")
        return
      }
      if link.readEnded {
        promise.resolve(nil as Data?)
        return
      }
      link.connection.receive(minimumIncompleteLength: 1, maximumLength: 64 << 10) { data, _, isComplete, error in
        link.readEnded = isComplete
        if let data, !data.isEmpty {
          promise.resolve(data)
        } else if let error {
          promise.reject("ERR_FORWARD_READ", error.localizedDescription)
        } else {
          promise.resolve(nil as Data?)
        }
      }
    }
  }

  /// Sends `bytes` to the browser on connection `id`, resolving once the system took all of them.
  func write(id: Int, bytes: Data, promise: Promise) {
    queue.async {
      guard let link = self.links[id] else {
        promise.reject("ERR_FORWARD_CLOSED", "The connection is closed.")
        return
      }
      link.connection.send(content: bytes, completion: .contentProcessed { error in
        if let error {
          promise.reject("ERR_FORWARD_WRITE", error.localizedDescription)
        } else {
          promise.resolve()
        }
      })
    }
  }

  /// Tells the browser nothing more comes on connection `id`, as a TCP half-close does.
  func end(id: Int) {
    queue.async {
      self.links[id]?.connection.send(
        content: nil,
        contentContext: .finalMessage,
        isComplete: true,
        completion: .idempotent
      )
    }
  }

  /// Closes connection `id`: gracefully, or with a reset when `abort` is set.
  func close(id: Int, abort: Bool) {
    queue.async {
      let connection = self.links.removeValue(forKey: id)?.connection
      if abort {
        connection?.forceCancel()
      } else {
        connection?.cancel()
      }
    }
  }

  /// Stops listening and closes every connection.
  func stop() {
    queue.async {
      self.listener?.cancel()
      self.listener = nil
      for link in self.links.values {
        link.connection.cancel()
      }
      self.links.removeAll()
    }
  }

  override func sharedObjectDidRelease() {
    stop()
  }

  /// Runs on `queue`.
  private func accept(_ connection: NWConnection) {
    let id = nextID
    nextID += 1
    links[id] = Link(connection)

    connection.stateUpdateHandler = { [weak self] state in
      switch state {
      case .failed, .cancelled:
        self?.links.removeValue(forKey: id)
      default:
        break
      }
    }
    connection.start(queue: queue)
    emit(event: "connection", payload: ["id": id])
  }
}
