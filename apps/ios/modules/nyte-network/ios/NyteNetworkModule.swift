import ExpoModulesCore
import Network

public final class NyteNetworkModule: Module {
  private var monitor: NWPathMonitor?

  public func definition() -> ModuleDefinition {
    Name("NyteNetwork")

    Events("onChange")

    OnStartObserving {
      guard monitor == nil else {
        return
      }
      let next = NWPathMonitor()
      next.pathUpdateHandler = { [weak self] path in
        self?.sendEvent("onChange", ["satisfied": path.status == .satisfied])
      }
      next.start(queue: .main)
      monitor = next
    }

    OnStopObserving {
      monitor?.cancel()
      monitor = nil
    }
  }
}
