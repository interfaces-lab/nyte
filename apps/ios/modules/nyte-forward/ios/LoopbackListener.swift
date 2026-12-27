import ExpoModulesCore
import Foundation
import Network

/// 127.0.0.1 only: Network.framework won't share a port between 127.0.0.1 and ::1 without address
/// reuse, which would also let it bind over another app's port. A browser that tries ::1 for
/// `localhost` falls back to it.
///
/// iOS may close the listening socket while the app is suspended. The listener then resets the
/// connections it had accepted, says `stopped`, and accepts nothing until `listen` is called again.
/// `stop` ends a listener that is still starting too, and fails its `listen`.
final class LoopbackListener: SharedObject {
  private final class Link {
    let connection: NWConnection
    var readEnded = false

    init(_ connection: NWConnection) {
      self.connection = connection
    }
  }

  private let queue = DispatchQueue(label: "dev.nyte.forward.listener")
  private var listener: NWListener?
  private var starting: Promise?
  private var links: [Int: Link] = [:]
  private var nextID = 1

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

      self.listener = listener
      self.starting = promise
      listener.stateUpdateHandler = { [weak self, weak listener] state in
        guard let self, let listener, self.listener === listener else {
          return
        }
        switch state {
        case .ready:
          self.starting?.resolve(Int(listener.port?.rawValue ?? 0))
          self.starting = nil
        case .waiting(let error), .failed(let error):
          listener.stateUpdateHandler = nil
          listener.cancel()
          self.listener = nil
          if let starting = self.starting {
            self.starting = nil
            starting.reject("ERR_FORWARD_LISTEN", error.localizedDescription)
            return
          }
          for link in self.links.values {
            link.connection.forceCancel()
          }
          self.links.removeAll()
          self.emit(event: "stopped")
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

  func stop() {
    queue.async {
      self.listener?.stateUpdateHandler = nil
      self.listener?.cancel()
      self.listener = nil
      self.starting?.reject("ERR_FORWARD_LISTEN", "The listener stopped.")
      self.starting = nil
      for link in self.links.values {
        link.connection.cancel()
      }
      self.links.removeAll()
    }
  }

  override func sharedObjectDidRelease() {
    stop()
  }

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
