import ExpoModulesCore

public final class NyteTailscaleModule: Module {
  private let control = DispatchQueue(label: "dev.nyte.tailscale.control")
  private let watcher = TailnetWatcher()
  private let waker = TailnetWaker()
  private let signIn = TailnetSignIn()

  public func definition() -> ModuleDefinition {
    Name("NyteTailscale")

    Events("onStatus", "onReturn")

    OnCreate { [weak self] in
      self?.watcher.start { [weak self] status in
        self?.report(status)
      }
    }

    OnDestroy {
      self.watcher.cancel()
    }

    // React Native first tells JavaScript of a return once the app is active, about 250 ms later.
    OnAppEntersForeground {
      self.sendEvent("onReturn")
    }

    Function("status") {
      TailnetCore.status().payload
    }

    AsyncFunction("start") { (controlURL: String) in
      try TailnetNode.start(controlURL: controlURL)
    }.runOnQueue(control)

    AsyncFunction("stop") {
      TailnetLaunch.forget()
      TailnetCore.stop()
    }.runOnQueue(control)

    AsyncFunction("wake") { (awayMillis: Double, promise: Promise) in
      self.waker.wake(away: .milliseconds(awayMillis), promise, on: self.control)
    }

    AsyncFunction("signIn") { (controlURL: String, promise: Promise) in
      do {
        try TailnetNode.start(controlURL: controlURL)

        guard let page = try TailnetNode.signInPage() else {
          promise.resolve(TailnetSignIn.Outcome.signedIn.rawValue)
          return
        }
        DispatchQueue.main.async { self.present(page, promise) }
      } catch {
        promise.reject(error)
      }
    }.runOnQueue(control)

    AsyncFunction("signOut") {
      TailnetLaunch.forget()
      try TailnetCore.logout()
    }.runOnQueue(control)

    Function("forgetLaunch") {
      TailnetLaunch.forget()
    }

    AsyncFunction("probe") { (url: URL) async -> Int? in
      await TailnetProbe.status(of: url)
    }

    Class(TailnetSocket.self) {
      Constructor { (url: URL, subprotocol: String?, inflates: Bool) in
        TailnetSocket(url: url, subprotocol: subprotocol, inflates: inflates)
      }

      Function("ready") { (socket: TailnetSocket) in
        socket.ready()
      }

      Function("sendText") { (socket: TailnetSocket, text: String) in
        socket.send(.string(text))
      }

      Function("sendBytes") { (socket: TailnetSocket, bytes: Data) in
        socket.send(.data(bytes))
      }

      Function("close") { (socket: TailnetSocket, code: Int, reason: String) in
        socket.close(code: code, reason: reason)
      }
    }

    Class(TailnetTransfer.self) {
      Constructor {
        TailnetTransfer()
      }

      AsyncFunction("fetch") {
        (transfer: TailnetTransfer, url: URL, method: String, headers: [String: String], body: Data?, promise: Promise) in
        transfer.fetch(url: url, method: method, headers: headers, body: body, promise: promise)
      }

      AsyncFunction("upload") {
        (transfer: TailnetTransfer, url: URL, method: String, headers: [String: String], file: URL, promise: Promise) in
        transfer.upload(url: url, method: method, headers: headers, file: file, promise: promise)
      }

      AsyncFunction("download") {
        (transfer: TailnetTransfer, url: URL, headers: [String: String], destination: URL?, promise: Promise) in
        transfer.download(url: url, headers: headers, destination: destination, promise: promise)
      }

      Function("cancel") { (transfer: TailnetTransfer) in
        transfer.cancel()
      }
    }
  }

  private func report(_ status: TailnetStatus) {
    sendEvent("onStatus", status.payload)

    if status.isSignedIn {
      DispatchQueue.main.async { self.signIn.complete() }
    }
  }

  private func present(_ page: URL, _ promise: Promise) {
    if TailnetCore.status().isSignedIn {
      promise.resolve(TailnetSignIn.Outcome.signedIn.rawValue)
      return
    }

    guard !signIn.isPresenting else {
      promise.reject(TailnetError("Tailscale sign-in is already open."))
      return
    }
    signIn.present(page) { outcome in
      promise.resolve(outcome.rawValue)
    }
  }
}
