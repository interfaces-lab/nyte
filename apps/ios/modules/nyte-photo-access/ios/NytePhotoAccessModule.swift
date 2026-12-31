import ExpoModulesCore
import ImageIO
import Photos
import PhotosUI
import UIKit
import VisionKit

public final class NytePhotoAccessModule: Module {
  public func definition() -> ModuleDefinition {
    Name("NytePhotoAccess")

    Constant("liveTextSupported") { ImageAnalyzer.isSupported }

    AsyncFunction("showLiveText") { (uri: String, promise: Promise) in
      guard ImageAnalyzer.isSupported, let file = LiveTextPhoto.file(uri) else {
        promise.reject("ERR_LIVE_TEXT", "Live Text is unavailable for this photo.")
        return
      }
      MainActor.assumeIsolated {
        guard let presenter = appContext?.utilities?.currentViewController(),
          presenter.viewIfLoaded?.window != nil, presenter.presentedViewController == nil,
          !presenter.isBeingPresented, !presenter.isBeingDismissed
        else {
          promise.reject("ERR_PHOTO_PRESENTER", "Live Text has no presenting view controller.")
          return
        }
        let photo = LiveTextController(file: file, dismissed: { promise.resolve() })
        let navigation = UINavigationController(rootViewController: photo)
        navigation.modalPresentationStyle = .fullScreen
        navigation.overrideUserInterfaceStyle = .dark
        presenter.present(navigation, animated: true)
      }
    }.runOnQueue(.main)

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

private enum LiveTextPhoto {
  static func file(_ uri: String) -> URL? {
    guard let url = URL(string: uri), url.isFileURL, (url.host ?? "").isEmpty else { return nil }
    return url
  }

  static func decode(_ file: URL) -> CGImage? {
    guard let source = CGImageSourceCreateWithURL(file as CFURL, nil),
      CGImageSourceGetCount(source) > 0
    else { return nil }
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: 3072,
      kCGImageSourceShouldCacheImmediately: true,
    ]
    return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
  }
}

private final class LiveTextController: UIViewController, UIScrollViewDelegate {
  private let file: URL
  private var dismissed: (() -> Void)?
  private let scroll = UIScrollView()
  private let photo = UIImageView()
  private let interaction = ImageAnalysisInteraction()
  private var task: Task<Void, Never>?
  private var viewport = CGSize.zero

  init(file: URL, dismissed: @escaping () -> Void) {
    self.file = file
    self.dismissed = dismissed
    super.init(nibName: nil, bundle: nil)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .systemBackground
    navigationItem.leftBarButtonItem = UIBarButtonItem(
      barButtonSystemItem: .close, target: self, action: #selector(close))
    let progress = UIActivityIndicatorView(style: .medium)
    progress.accessibilityLabel = "Finding text"
    progress.startAnimating()
    navigationItem.titleView = progress

    scroll.delegate = self
    scroll.contentInsetAdjustmentBehavior = .never
    view.addSubview(scroll)
    photo.contentMode = .scaleAspectFit
    photo.isUserInteractionEnabled = true
    photo.addInteraction(interaction)
    scroll.addSubview(photo)
    task = Task { [weak self, file] in
      let decoded = await Task.detached(priority: .userInitiated) { LiveTextPhoto.decode(file) }.value
      guard !Task.isCancelled else { return }
      guard let decoded else {
        self?.status("Couldn't open photo")
        return
      }
      let image = UIImage(cgImage: decoded)
      self?.photo.image = image
      self?.photo.frame = CGRect(origin: .zero, size: image.size)
      self?.scroll.contentSize = image.size
      self?.view.setNeedsLayout()
      do {
        let analysis = try await ImageAnalyzer().analyze(image, configuration: .init(.text))
        guard !Task.isCancelled else { return }
        self?.show(analysis)
      } catch {
        if !Task.isCancelled { self?.status("Couldn't read text") }
      }
    }
  }

  private func show(_ analysis: ImageAnalysis) {
    guard analysis.hasResults(for: .text) else {
      status("No text found")
      return
    }
    interaction.analysis = analysis
    interaction.preferredInteractionTypes = .textSelection
    interaction.selectableItemsHighlighted = true
    status("Live Text")
  }

  private func status(_ message: String) {
    navigationItem.titleView = nil
    title = message
    UIAccessibility.post(notification: .announcement, argument: message)
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    scroll.frame = view.safeAreaLayoutGuide.layoutFrame
    let size = scroll.bounds.size
    guard let image = photo.image, size.width > 0, size.height > 0, size != viewport else { return }
    viewport = size
    let fit = min(size.width / image.size.width, size.height / image.size.height)
    scroll.maximumZoomScale = max(scroll.minimumZoomScale, fit * 4)
    scroll.minimumZoomScale = fit
    scroll.zoomScale = fit
    centerPhoto()
  }

  func viewForZooming(in scrollView: UIScrollView) -> UIView? { photo }

  func scrollViewDidZoom(_ scrollView: UIScrollView) {
    centerPhoto()
  }

  private func centerPhoto() {
    photo.center = CGPoint(
      x: max(scroll.bounds.width, photo.frame.width) / 2,
      y: max(scroll.bounds.height, photo.frame.height) / 2)
  }

  @objc private func close() {
    dismiss(animated: true)
  }

  override func accessibilityPerformEscape() -> Bool {
    close()
    return true
  }

  override func viewDidDisappear(_ animated: Bool) {
    super.viewDidDisappear(animated)
    guard isBeingDismissed || navigationController?.isBeingDismissed == true
      || navigationController?.presentingViewController == nil else { return }
    task?.cancel()
    interaction.analysis = nil
    dismissed?()
    dismissed = nil
  }
}
