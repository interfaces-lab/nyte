import ExpoModulesCore
import SafariServices
import UIKit

/// Opens a web server on the host's own machine from this phone: `LoopbackListener` takes the
/// browser's connections on this phone's loopback, JavaScript carries them to the host, and
/// `browse` shows the page in Safari inside the app, which keeps the app in front, and so its
/// listeners up, while the page is open.
public final class NyteForwardModule: Module {
  /// Main thread only.
  private var browser: BrowserSession?

  public func definition() -> ModuleDefinition {
    Name("NyteForward")

    Class(LoopbackListener.self) {
      Constructor {
        LoopbackListener()
      }

      AsyncFunction("listen") { (listener: LoopbackListener, port: Int, promise: Promise) in
        listener.listen(port: port, promise: promise)
      }

      AsyncFunction("read") { (listener: LoopbackListener, id: Int, promise: Promise) in
        listener.read(id: id, promise: promise)
      }

      AsyncFunction("write") { (listener: LoopbackListener, id: Int, bytes: Data, promise: Promise) in
        listener.write(id: id, bytes: bytes, promise: promise)
      }

      Function("end") { (listener: LoopbackListener, id: Int) in
        listener.end(id: id)
      }

      Function("close") { (listener: LoopbackListener, id: Int, abort: Bool) in
        listener.close(id: id, abort: abort)
      }

      Function("stop") { (listener: LoopbackListener) in
        listener.stop()
      }
    }

    AsyncFunction("browse") { (url: URL, promise: Promise) in
      guard self.browser == nil else {
        promise.reject("ERR_FORWARD_BROWSE", "A page is already open.")
        return
      }
      guard let presenter = self.appContext?.utilities?.currentViewController() else {
        promise.reject("ERR_FORWARD_BROWSE", "There's nothing to show the page from.")
        return
      }
      let session = BrowserSession {
        self.browser = nil
        promise.resolve()
      }
      self.browser = session

      let controller = SFSafariViewController(url: url)
      controller.dismissButtonStyle = .done
      controller.delegate = session
      presenter.present(controller, animated: true)
    }.runOnQueue(.main)
  }
}

/// Reports when the person closes the page.
private final class BrowserSession: NSObject, SFSafariViewControllerDelegate {
  private var finished: (() -> Void)?

  init(finished: @escaping () -> Void) {
    self.finished = finished
  }

  func safariViewControllerDidFinish(_ controller: SFSafariViewController) {
    finished?()
    finished = nil
  }
}
