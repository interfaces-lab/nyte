import ExpoModulesCore
import Network

/// The phone's network path, as `{ satisfied, interfaces }`. `onChange` reports the path when the
/// first listener subscribes and on every update after; `current` is the path last reported, so a
/// later listener gets its own first report from JavaScript.
public final class NyteNetworkModule: Module {
  private let queue = DispatchQueue(label: "dev.nyte.network")
  private let lock = NSLock()
  // Touched under `lock`.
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

  /// Starts a monitor unless one runs. A monitor reports the current path as soon as it starts.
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

  /// Runs on `queue`. A monitor that was stopped reports nothing.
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
