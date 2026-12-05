import AVFoundation
import ExpoModulesCore
import Photos
import UIKit

/// A photo or video in the composer's grid that a long press previews full size: it lifts out of
/// its cell over a blur, with one action under it that adds it to the message or takes it out. A
/// tap outside, a swipe down or VoiceOver's escape puts it back into the cell.
///
/// The grid draws in a view keyboard-controller puts straight on the window, outside any view
/// controller, where UIKit's context menu doesn't present. So the preview is a view of its own on
/// the same window, above the panel.
final class PhotoPeekView: ExpoView {
  let onPeekAction = EventDispatcher()

  /// The library item, as the `ph://<local identifier>` URI expo-media-library hands out.
  var asset = ""

  /// The action under the preview, such as "Add to Message"; none shows while it is empty.
  var actionTitle = ""

  var actionSymbol = ""

  var actionEnabled = true

  private weak var overlay: PhotoPeekOverlay?

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    let hold = UILongPressGestureRecognizer(target: self, action: #selector(held(_:)))
    hold.minimumPressDuration = 0.4
    addGestureRecognizer(hold)
  }

  @objc private func held(_ hold: UILongPressGestureRecognizer) {
    guard hold.state == .began, overlay == nil, let window else { return }

    let identifier = asset.hasPrefix("ph://") ? String(asset.dropFirst("ph://".count)) : asset

    guard !identifier.isEmpty,
      let item = PHAsset.fetchAssets(withLocalIdentifiers: [identifier], options: nil).firstObject
    else { return }

    UIImpactFeedbackGenerator(style: .medium).impactOccurred()
    let action = actionTitle.isEmpty
      ? nil
      : PhotoPeekOverlay.Action(title: actionTitle, symbol: actionSymbol, enabled: actionEnabled) {
        [weak self] in self?.onPeekAction()
      }
    let shown = PhotoPeekOverlay(asset: item, action: action) { [weak self] in
      guard let self, let window = self.window else { return nil }
      return self.convert(self.bounds, to: window)
    }
    overlay = shown
    shown.show(in: window)
  }
}

/// The lifted preview, its blur and its action button.
private final class PhotoPeekOverlay: UIView {
  struct Action {
    let title: String
    let symbol: String
    let enabled: Bool
    let run: () -> Void
  }

  private let asset: PHAsset
  private let action: Action?
  private let source: () -> CGRect?
  private let blur = UIVisualEffectView(effect: nil)
  private let card = UIView()
  private let imageView = UIImageView()
  private let button = UIButton(type: .system)
  private var player: AVPlayer?
  private var playerLayer: AVPlayerLayer?
  private var loop: NSObjectProtocol?
  private var imageRequest: PHImageRequestID?
  private var videoRequest: PHImageRequestID?
  private var target = CGRect.zero
  private var closing = false

  init(asset: PHAsset, action: Action?, source: @escaping () -> CGRect?) {
    self.asset = asset
    self.action = action
    self.source = source
    super.init(frame: .zero)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  deinit {
    if let imageRequest { PHImageManager.default().cancelImageRequest(imageRequest) }
    if let videoRequest { PHImageManager.default().cancelImageRequest(videoRequest) }
    player?.pause()
    if let loop { NotificationCenter.default.removeObserver(loop) }
  }

  func show(in window: UIWindow) {
    frame = window.bounds
    autoresizingMask = [.flexibleWidth, .flexibleHeight]
    accessibilityViewIsModal = true
    window.addSubview(self)

    blur.frame = bounds
    blur.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    addSubview(blur)
    blur.contentView.addGestureRecognizer(
      UITapGestureRecognizer(target: self, action: #selector(dismissTapped)))

    card.layer.cornerRadius = 16
    card.layer.cornerCurve = .continuous
    card.clipsToBounds = true
    card.backgroundColor = .secondarySystemBackground
    imageView.contentMode = .scaleAspectFill
    imageView.frame = card.bounds
    imageView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    card.addSubview(imageView)
    card.isAccessibilityElement = true
    card.accessibilityTraits = .image
    card.accessibilityLabel = asset.mediaType == .video ? "Video" : "Photo"
    card.addGestureRecognizer(UIPanGestureRecognizer(target: self, action: #selector(dragged(_:))))
    card.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(dismissTapped)))
    addSubview(card)

    if let action { addButton(action) }

    target = fittedFrame()
    let start = source() ?? target
    card.frame = start
    loadImage()

    let reduced = UIAccessibility.isReduceMotionEnabled

    if reduced {
      card.frame = target
      card.alpha = 0
    }

    button.alpha = 0
    UIView.animate(
      withDuration: reduced ? 0.2 : 0.42, delay: 0, usingSpringWithDamping: reduced ? 1 : 0.86,
      initialSpringVelocity: 0
    ) {
      self.blur.effect = UIBlurEffect(style: .systemThinMaterialDark)
      self.card.frame = self.target
      self.card.alpha = 1
      self.button.alpha = 1
    }

    UIAccessibility.post(notification: .screenChanged, argument: card)
  }

  override func accessibilityPerformEscape() -> Bool {
    close(then: nil)
    return true
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    playerLayer?.frame = card.bounds
  }

  private func addButton(_ action: Action) {
    var configuration = UIButton.Configuration.glass()
    configuration.title = action.title
    configuration.image = action.symbol.isEmpty ? nil : UIImage(systemName: action.symbol)
    configuration.imagePadding = 6
    configuration.cornerStyle = .capsule
    button.configuration = configuration
    button.isEnabled = action.enabled
    button.addTarget(self, action: #selector(actionTapped), for: .touchUpInside)
    button.sizeToFit()
    addSubview(button)
  }

  /// The item at its own aspect ratio, as large as fits above its button.
  private func fittedFrame() -> CGRect {
    let insets = safeAreaInsets
    let room = bounds.inset(by: insets).insetBy(dx: 16, dy: 16)
    let buttonRoom: CGFloat = action == nil ? 0 : 64
    let space = CGSize(width: room.width, height: room.height - buttonRoom)
    let width = CGFloat(asset.pixelWidth)
    let height = CGFloat(asset.pixelHeight)
    let scale = width > 0 && height > 0 ? min(space.width / width, space.height / height) : 1
    let size = width > 0 && height > 0
      ? CGSize(width: (width * scale).rounded(), height: (height * scale).rounded())
      : CGSize(width: space.width, height: space.width)
    let origin = CGPoint(
      x: room.midX - size.width / 2,
      y: room.minY + (space.height - size.height) / 2)
    let frame = CGRect(origin: origin, size: size)
    button.center = CGPoint(x: room.midX, y: frame.maxY + 16 + button.bounds.height / 2)

    return frame
  }

  private func loadImage() {
    let options = PHImageRequestOptions()
    options.deliveryMode = .opportunistic
    options.isNetworkAccessAllowed = true
    let scale = traitCollection.displayScale
    let size = CGSize(width: target.width * scale, height: target.height * scale)

    imageRequest = PHImageManager.default().requestImage(
      for: asset, targetSize: size, contentMode: .aspectFill, options: options
    ) { [weak self] image, _ in
      guard let image else { return }
      self?.imageView.image = image
    }

    guard asset.mediaType == .video else { return }
    let video = PHVideoRequestOptions()
    video.isNetworkAccessAllowed = true
    videoRequest = PHImageManager.default().requestPlayerItem(forVideo: asset, options: video) {
      [weak self] item, _ in
      guard let item else { return }
      DispatchQueue.main.async { self?.play(item) }
    }
  }

  private func play(_ item: AVPlayerItem) {
    guard !closing else { return }
    let player = AVPlayer(playerItem: item)
    player.isMuted = true
    let layer = AVPlayerLayer(player: player)
    layer.videoGravity = .resizeAspectFill
    layer.frame = card.bounds
    card.layer.addSublayer(layer)
    loop = NotificationCenter.default.addObserver(
      forName: AVPlayerItem.didPlayToEndTimeNotification, object: item, queue: .main
    ) { [weak player] _ in
      player?.seek(to: .zero)
      player?.play()
    }
    self.player = player
    playerLayer = layer
    player.play()
  }

  @objc private func dismissTapped() {
    close(then: nil)
  }

  @objc private func actionTapped() {
    close(then: action?.run)
  }

  @objc private func dragged(_ pan: UIPanGestureRecognizer) {
    let moved = pan.translation(in: self)

    switch pan.state {
    case .changed:
      let pulled = max(0, moved.y)
      let shrink = 1 - min(0.3, pulled / bounds.height)
      card.transform = CGAffineTransform(translationX: moved.x, y: moved.y).scaledBy(x: shrink, y: shrink)
      blur.alpha = 1 - min(1, pulled / (bounds.height / 2))
      button.alpha = blur.alpha
    case .ended, .cancelled:
      let speed = pan.velocity(in: self).y

      if pan.state == .ended && (moved.y > 80 || speed > 800) {
        close(then: nil)
        return
      }

      UIView.animate(
        withDuration: 0.3, delay: 0, usingSpringWithDamping: 0.8, initialSpringVelocity: 0
      ) {
        self.card.transform = .identity
        self.blur.alpha = 1
        self.button.alpha = 1
      }
    default:
      break
    }
  }

  /// Puts the item back into its cell, or fades it under Reduce Motion, then runs `then`.
  private func close(then: (() -> Void)?) {
    guard !closing else { return }
    closing = true
    player?.pause()
    let reduced = UIAccessibility.isReduceMotionEnabled
    let back = reduced ? nil : source()

    UIView.animate(
      withDuration: reduced ? 0.2 : 0.34, delay: 0, usingSpringWithDamping: 1,
      initialSpringVelocity: 0,
      animations: {
        self.blur.effect = nil
        self.blur.alpha = 1
        self.button.alpha = 0

        if let back {
          self.card.transform = .identity
          self.card.frame = back
        } else {
          self.card.alpha = 0
        }
      },
      completion: { _ in
        self.removeFromSuperview()
        then?()
      })
  }
}
