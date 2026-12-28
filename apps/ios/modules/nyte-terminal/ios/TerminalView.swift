import ExpoModulesCore
import UIKit

final class TerminalView: ExpoView, UIScrollViewDelegate, UIGestureRecognizerDelegate {
  let onInput = EventDispatcher()
  let onFit = EventDispatcher()
  let onTitle = EventDispatcher()

  private static let margin: CGFloat = 12
  private static let mostZoom: CGFloat = 3

  private let screen = TerminalScreen()
  private let canvas: TerminalCanvas
  private let scroller = UIScrollView()
  private let field = TerminalInputField()
  private let keyBar = TerminalKeyBar()
  private lazy var wheel = UIPanGestureRecognizer(target: self, action: #selector(turnWheel(_:)))
  private lazy var pinch = UIPinchGestureRecognizer(target: self, action: #selector(pinched(_:)))
  private let motion = TerminalMotion()

  private var fitted: (columns: Int, rows: Int)?
  private var title = ""
  private var pinned = true
  private var pinchedZoom: CGFloat = 0
  private var turned: CGFloat = 0
  private var keyboardTop: CGFloat?
  private var focusWhenAccepting = false

  var typing = false {
    didSet {
      guard typing != oldValue else { return }
      pinchedZoom = 0
      pinned = true
      setNeedsLayout()
    }
  }

  var accepting = true {
    didSet {
      if !accepting {
        field.resignFirstResponder()
      } else if focusWhenAccepting {
        focus()
      }
    }
  }

  var preview = false {
    didSet { setNeedsLayout() }
  }

  var fontSize: CGFloat = 11.5 {
    didSet {
      guard fontSize != oldValue else { return }
      canvas.setFont(size: fontSize)
      setNeedsLayout()
    }
  }

  var topInset: CGFloat = 0 {
    didSet { if topInset != oldValue { setNeedsLayout() } }
  }

  var bottomInset: CGFloat = 0 {
    didSet { if bottomInset != oldValue { setNeedsLayout() } }
  }

  var colors: TerminalColors? {
    didSet {
      applyColors()
      canvas.setNeedsDisplay()
    }
  }

  required init(appContext: AppContext? = nil) {
    canvas = TerminalCanvas(fontSize: 11.5)
    super.init(appContext: appContext)
    clipsToBounds = true
    canvas.screen = screen
    addSubview(canvas)

    scroller.delegate = self
    scroller.alwaysBounceVertical = true
    scroller.isDirectionalLockEnabled = true
    scroller.showsHorizontalScrollIndicator = false
    scroller.contentInsetAdjustmentBehavior = .never
    scroller.scrollsToTop = false
    scroller.topEdgeEffect.isHidden = true
    scroller.bottomEdgeEffect.isHidden = true
    addSubview(scroller)
    addSubview(field)

    field.inputAccessoryView = keyBar
    field.onInput = { [weak self] input in self?.send(input) }
    field.onLatch = { [weak self] latched in self?.keyBar.show(latched: latched) }
    field.onFocus = { [weak self] focused in
      self?.canvas.hasKeyboard = focused
      self?.moveForKeyboard()
    }
    keyBar.onInput = { [weak self] input in self?.field.send(input) }
    keyBar.onModifier = { [weak self] modifier in self?.field.toggle(modifier) }
    keyBar.onPaste = { [weak self] in
      if let pasted = UIPasteboard.general.string, !pasted.isEmpty { self?.field.send(.paste(pasted)) }
    }
    keyBar.onHide = { [weak self] in self?.field.resignFirstResponder() }

    scroller.isAccessibilityElement = true
    scroller.accessibilityLabel = "Terminal"
    scroller.accessibilityTraits = .allowsDirectInteraction
    scroller.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(tapped)))
    scroller.addGestureRecognizer(UILongPressGestureRecognizer(target: self, action: #selector(pressed(_:))))
    wheel.maximumNumberOfTouches = 1
    wheel.delegate = self
    scroller.addGestureRecognizer(wheel)
    scroller.addGestureRecognizer(pinch)

    NotificationCenter.default.addObserver(
      self, selector: #selector(keyboardMoved(_:)), name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
  }

  private var covered: CGFloat {
    guard field.isFirstResponder, let keyboardTop, let window else { return bottomInset }
    return max(bottomInset, convert(bounds, to: window).maxY - keyboardTop + 8)
  }

  private var room: CGSize {
    CGSize(width: bounds.width - 2 * Self.margin, height: bounds.height - topInset - covered)
  }

  private var drawnCell: CGSize {
    CGSize(width: canvas.cell.width * canvas.zoom, height: canvas.cell.height * canvas.zoom)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    canvas.frame = bounds
    scroller.frame = bounds
    field.frame = CGRect(x: -2, y: bounds.height - 1, width: 1, height: 1)
    fit()
    layoutContent()
  }

  private func fit() {
    guard !preview, room.width > 0, room.height > 0 else { return }
    let grid = canvas.grid(fitting: room)
    guard fitted.map({ $0 != grid }) ?? true else { return }
    fitted = grid
    onFit(["columns": grid.columns, "rows": grid.rows])
  }

  private func layoutContent(animated: Bool = false) {
    guard let screen, room.width > 0, room.height > 0 else { return }
    let fitZoom = min(1, room.width / (CGFloat(screen.columns) * canvas.cell.width))
    canvas.zoom = typing || preview ? fitZoom : min(Self.mostZoom, max(fitZoom, pinchedZoom))

    let hasScreenToSpare = CGFloat(screen.rows) * drawnCell.height > room.height + 0.5
    let rows = hasScreenToSpare && !screen.isAlternateScreen ? screen.usedRows() : screen.totalRows
    let width = CGFloat(screen.columns) * drawnCell.width
    scroller.contentInset = UIEdgeInsets(top: topInset, left: 0, bottom: covered, right: 0)
    scroller.verticalScrollIndicatorInsets = scroller.contentInset
    scroller.contentSize = CGSize(
      width: width > room.width + 0.5 ? width + 2 * Self.margin : bounds.width, height: CGFloat(rows) * drawnCell.height)

    let wheels = typing && (screen.tracksMouse || screen.isAlternateScreen)
    wheel.isEnabled = wheels
    scroller.isScrollEnabled = !wheels
    pinch.isEnabled = !typing

    if pinned, !scroller.isTracking {
      let end = CGPoint(x: scroller.contentOffset.x, y: endOffset)
      if animated, window != nil, !UIAccessibility.isReduceMotionEnabled {
        motion.run(from: scroller.contentOffset.y, to: end.y) { [weak self] y in
          self?.scroller.contentOffset = CGPoint(x: end.x, y: y)
        }
      } else if !motion.ends(at: end.y) {
        motion.stop()
        scroller.contentOffset = end
      }
    }
    place()
  }

  private var endOffset: CGFloat {
    max(-topInset, scroller.contentSize.height + covered - bounds.height)
  }

  private func place() {
    let width = CGFloat(screen?.columns ?? 0) * drawnCell.width
    let left = width > room.width + 0.5 ? Self.margin - scroller.contentOffset.x : (bounds.width - width) / 2
    canvas.origin = CGPoint(x: left, y: -scroller.contentOffset.y)
    canvas.setNeedsDisplay()
  }

  func scrollViewDidScroll(_ scrollView: UIScrollView) {
    if scroller.isTracking || scroller.isDecelerating {
      motion.stop()
      pinned = scroller.contentOffset.y >= endOffset - drawnCell.height / 2
    }
    place()
  }

  func restore(_ snapshot: Data, size: Int) {
    guard let screen, screen.restore(snapshot, size: size) else { return }
    applyColors()
    changed()
  }

  func backfill(_ bytes: Data) {
    screen?.backfill(bytes)
    changed()
  }

  func write(_ bytes: Data) {
    screen?.write(bytes)
    changed()
  }

  func resize(columns: Int, rows: Int) {
    screen?.resize(columns: columns, rows: rows, cell: canvas.cell, scale: window?.screen.scale ?? 3)
    layoutContent()
  }

  func text() -> String {
    screen?.text() ?? ""
  }

  private func applyColors() {
    if let colors { screen?.apply(colors) }
  }

  private func changed() {
    layoutContent()
    guard let screen, screen.title != title else { return }
    title = screen.title
    onTitle(["title": title])
  }

  func focus() {
    focusWhenAccepting = !accepting
    if accepting { field.becomeFirstResponder() }
  }

  func blur() {
    focusWhenAccepting = false
    field.resignFirstResponder()
  }

  @objc private func keyboardMoved(_ note: Notification) {
    guard let frame = note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect, let window else { return }
    let top = window.convert(frame, from: window.screen.coordinateSpace).minY
    keyboardTop = top < window.bounds.maxY ? top : nil
    moveForKeyboard()
  }

  private func moveForKeyboard() {
    fit()
    layoutContent(animated: true)
  }

  private func send(_ input: TerminalInput) {
    if !pinned {
      pinned = true
      layoutContent(animated: true)
    }
    onInput(["parts": [input.part]])
  }

  @objc private func tapped() {
    if typing { focus() }
  }

  @objc private func pressed(_ gesture: UILongPressGestureRecognizer) {
    if gesture.state == .began { showText() }
  }

  func showText() {
    guard let presenter = appContext?.utilities?.currentViewController() else { return }
    let sheet = UINavigationController(rootViewController: TerminalCopySheet(text: text(), font: canvas.font))
    sheet.sheetPresentationController?.detents = [.medium(), .large()]
    sheet.sheetPresentationController?.prefersGrabberVisible = true
    presenter.present(sheet, animated: true)
  }

  @objc private func pinched(_ gesture: UIPinchGestureRecognizer) {
    guard gesture.state == .changed else { return }
    let before = canvas.zoom
    let point = gesture.location(in: self)
    let origin = canvas.origin
    pinchedZoom = before * gesture.scale
    gesture.scale = 1
    pinned = false
    layoutContent()
    let grown = canvas.zoom / before
    let most = max(0, scroller.contentSize.width - bounds.width)
    scroller.contentOffset = CGPoint(
      x: min(most, max(0, Self.margin - (point.x - (point.x - origin.x) * grown))),
      y: min(endOffset, max(-topInset, -(point.y - (point.y - origin.y) * grown))))
  }

  override func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool {
    guard gesture === wheel else { return super.gestureRecognizerShouldBegin(gesture) }
    let speed = wheel.velocity(in: self)
    return abs(speed.y) > abs(speed.x)
  }

  @objc private func turnWheel(_ gesture: UIPanGestureRecognizer) {
    let point = gesture.location(in: self)
    switch gesture.state {
    case .began:
      motion.stop()
      turned = 0
    case .changed:
      turnWheel(by: gesture.translation(in: self).y, at: point)
      gesture.setTranslation(.zero, in: self)
    case .ended:
      let speed = gesture.velocity(in: self).y
      let distance = speed * 0.32
      guard abs(distance) > drawnCell.height * 2 else { return }
      var last: CGFloat = 0
      motion.run(from: 0, to: distance, over: 0.9) { [weak self] now in
        self?.turnWheel(by: now - last, at: point)
        last = now
      }
    default:
      break
    }
  }

  private func turnWheel(by distance: CGFloat, at point: CGPoint) {
    turned += distance
    let lines = Int(turned / drawnCell.height)
    guard lines != 0 else { return }
    turned -= CGFloat(lines) * drawnCell.height
    let cell = canvas.cellPosition(at: point)
    onInput(["parts": [TerminalInput.wheel(lines: -lines, column: cell.column, row: cell.row).part]])
  }
}

private final class TerminalMotion {
  private var destination: CGFloat?
  private var link: CADisplayLink?
  private var from: CGFloat = 0
  private var began: CFTimeInterval = 0
  private var duration: CFTimeInterval = 0
  private var apply: (CGFloat) -> Void = { _ in }

  func run(from: CGFloat, to: CGFloat, over duration: CFTimeInterval = 0.4, apply: @escaping (CGFloat) -> Void) {
    if ends(at: to) { return }
    stop()
    guard abs(to - from) > 0.5 else { return apply(to) }
    self.from = from
    self.duration = duration
    self.apply = apply
    destination = to
    began = CACurrentMediaTime()
    let link = CADisplayLink(target: self, selector: #selector(step))
    link.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 120, preferred: 120)
    link.add(to: .main, forMode: .common)
    self.link = link
  }

  func ends(at end: CGFloat) -> Bool {
    destination.map { abs($0 - end) < 0.5 } ?? false
  }

  func stop() {
    link?.invalidate()
    link = nil
    destination = nil
  }

  @objc private func step(_ link: CADisplayLink) {
    guard let destination else { return stop() }
    let progress = min(1, (link.targetTimestamp - began) / duration)
    if progress == 1 { stop() }
    apply(from + (destination - from) * CGFloat(1 - pow(1 - progress, 4)))
  }
}
