import ExpoModulesCore
import SafariServices
import UIKit

/// `end` and `close` are asynchronous like `write`, so they reach the listener after the writes made
/// before them. As synchronous functions they could overtake a write and cut a page's last bytes.
///
/// `browse` shows the page in Safari inside the app, which keeps the app in front, and so its
/// listeners up, while the page is open. It answers once the page is up, also when one already is:
/// a second tap on a link opens nothing more.
///
/// A page that is open when the app leaves the front keeps its forwards for as long as iOS lets a
/// background task run, about half a minute: long enough to switch apps and back, or to load the
/// page in Safari from the sheet's button. After that iOS suspends the app and the page stops
/// loading until the app is in front again.
public final class NyteForwardModule: Module {
  private weak var page: SFSafariViewController?
  private var kept = UIBackgroundTaskIdentifier.invalid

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

      AsyncFunction("end") { (listener: LoopbackListener, id: Int) in
        listener.end(id: id)
      }

      AsyncFunction("close") { (listener: LoopbackListener, id: Int, abort: Bool) in
        listener.close(id: id, abort: abort)
      }

      Function("stop") { (listener: LoopbackListener) in
        listener.stop()
      }
    }

    AsyncFunction("browse") { (url: URL, promise: Promise) in
      guard self.page?.presentingViewController == nil else {
        promise.resolve()
        return
      }
      guard let presenter = self.appContext?.utilities?.currentViewController(),
        presenter.presentedViewController == nil
      else {
        promise.reject("ERR_FORWARD_BROWSE", "The page can't be shown right now. Open the link again.")
        return
      }

      let controller = SFSafariViewController(url: url)
      controller.dismissButtonStyle = .done
      self.page = controller
      presenter.present(controller, animated: true) {
        promise.resolve()
      }
    }.runOnQueue(.main)

    OnAppEntersBackground {
      guard self.page != nil else {
        return
      }
      self.kept = UIApplication.shared.beginBackgroundTask(withName: "Forwarded page") {
        self.release()
      }
    }

    OnAppEntersForeground {
      self.release()
    }
  }

  private func release() {
    guard kept != .invalid else {
      return
    }
    UIApplication.shared.endBackgroundTask(kept)
    kept = .invalid
  }
}
