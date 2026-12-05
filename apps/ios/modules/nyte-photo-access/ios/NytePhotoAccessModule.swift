import ExpoModulesCore
import Photos
import PhotosUI

public final class NytePhotoAccessModule: Module {
  public func definition() -> ModuleDefinition {
    Name("NytePhotoAccess")

    AsyncFunction("presentLimitedPicker") { (promise: Promise) in
      guard PHPhotoLibrary.authorizationStatus(for: .readWrite) == .limited else {
        promise.resolve()
        return
      }
      guard let controller = appContext?.utilities?.currentViewController() else {
        promise.reject("ERR_PHOTO_PRESENTER", "The photo picker has no presenting view controller.")
        return
      }
      PHPhotoLibrary.shared().presentLimitedLibraryPicker(from: controller) { _ in
        promise.resolve()
      }
    }.runOnQueue(.main)

    View(PhotoPeekView.self) {
      Events("onPeekAction")

      Prop("asset") { (view: PhotoPeekView, asset: String) in
        view.asset = asset
      }

      Prop("actionTitle") { (view: PhotoPeekView, title: String) in
        view.actionTitle = title
      }

      Prop("actionSymbol") { (view: PhotoPeekView, symbol: String) in
        view.actionSymbol = symbol
      }

      Prop("actionEnabled") { (view: PhotoPeekView, enabled: Bool) in
        view.actionEnabled = enabled
      }
    }
  }
}
