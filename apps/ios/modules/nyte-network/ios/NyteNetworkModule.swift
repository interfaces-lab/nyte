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
        self?.sendEvent("onChange", [
          "satisfied": path.status == .satisfied,
          "interface": NyteNetworkModule.interface(of: path),
          "expensive": path.isExpensive,
        ])
      }
      next.start(queue: .main)
      monitor = next
    }

    OnStopObserving {
      monitor?.cancel()
      monitor = nil
    }
  }

  private static func interface(of path: NWPath) -> String {
    if path.usesInterfaceType(.wifi) {
      return "wifi"
    }
    if path.usesInterfaceType(.cellular) {
      return "cellular"
    }
    if path.usesInterfaceType(.wiredEthernet) {
      return "wired"
    }
    if path.usesInterfaceType(.other) {
      return "other"
    }
    return "none"
  }
}
