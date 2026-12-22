import ExpoModulesCore
import Network

public final class NyteNetworkModule: Module {
  private let queue = DispatchQueue(label: "dev.nyte.network")
  private let lock = NSLock()
  private var monitor: NWPathMonitor?
  private var latest: [String: Any]?

  public func definition() -> ModuleDefinition {
    Name("NyteNetwork")

    Events("onChange")

    Function("current") { () -> [String: Any]? in
      self.lock.lock()
      defer { self.lock.unlock() }
      return self.latest
    }

    OnStartObserving {
      self.startMonitor()
    }

    OnStopObserving {
      self.lock.lock()
      let stopped = self.monitor
      self.monitor = nil
      self.latest = nil
      self.lock.unlock()

      stopped?.cancel()
    }
  }

  private func startMonitor() {
    lock.lock()
    guard monitor == nil else {
      lock.unlock()
      return
    }
    let next = NWPathMonitor()
    monitor = next
    lock.unlock()

    next.pathUpdateHandler = { [weak self, weak next] path in
      self?.report(path, from: next)
    }
    next.start(queue: queue)
  }

  private func report(_ path: NWPath, from source: NWPathMonitor?) {
    let payload: [String: Any] = [
      "satisfied": path.status == .satisfied,
      "interfaces": path.interfaceFingerprint,
    ]

    lock.lock()
    guard let source, monitor === source else {
      lock.unlock()
      return
    }
    latest = payload
    lock.unlock()

    sendEvent("onChange", payload)
  }
}
