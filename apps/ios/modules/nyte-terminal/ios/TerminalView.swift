import ExpoModulesCore
import UIKit

/// A terminal as React Native mounts it. JavaScript follows the terminal's lane on `/api/data`
/// and hands this view the snapshot, the raw output and each size in stream order; the view keeps
/// its own libghostty emulator, draws it, and reports typing as structured input.
///
/// While another device owns the size, the grid is drawn at the owner's size, scaled down to fit
/// the width, with pinch to zoom and drag to pan. While this phone owns it, the grid is this
/// phone's, and a vertical drag scrolls back: wheel events to a program that tracks the mouse,
/// arrow keys to a full-screen program, and the phone's own history otherwise.
final class TerminalView: ExpoView, UIScrollViewDelegate {
  let onInput = EventDispatcher()
  let onFit = EventDispatcher()

  private let screen = TerminalScreen()
  private let scroller = UIScrollView()
  private let canvas: TerminalCanvas
  private let field = TerminalInputField()
  private let keyBar = TerminalKeyBar()
  private lazy var scrollback = UIPanGestureRecognizer(target: self, action: #selector(scrollBack(_:)))
  private var fitted: (columns: Int, rows: Int)?
  private var scrolled: CGFloat = 0

  /// This phone owns the terminal's size, so it is typed on rather than watched.
  var typing = false {
    didSet {
      guard typing != oldValue else { return }
      applyMode()
    }
  }

  var accepting = true {
    didSet {
      if !accepting { field.resignFirstResponder() }
    }
  }

  var fontSize: CGFloat = 11.5 {
    didSet {
      guard fontSize != oldValue else { return }
      canvas.setFont(size: fontSize)
      layoutGrid()
      setNeedsLayout()
    }
  }

  required init(appContext: AppContext? = nil) {
    canvas = TerminalCanvas(fontSize: 11.5)
    super.init(appContext: appContext)
    clipsToBounds = true
    backgroundColor = .black
    canvas.screen = screen

    scroller.delegate = self
    scroller.bouncesZoom = true
    scroller.maximumZoomScale = 3
    scroller.showsVerticalScrollIndicator = false
    scroller.showsHorizontalScrollIndicator = false
    scroller.contentInsetAdjustmentBehavior = .never
    scroller.addSubview(canvas)
    addSubview(scroller)
    addSubview(field)

    field.inputAccessoryView = keyBar
    field.onInput = { [weak self] input in self?.send(input) }
    field.onLatch = { [weak self] latched in self?.keyBar.showControl(latched: latched) }
    keyBar.onInput = { [weak self] input in self?.field.send(input) }
    keyBar.onControl = { [weak self] in self?.field.controlLatched.toggle() }
    keyBar.onPaste = { [weak self] in
      if let pasted = UIPasteboard.general.string, !pasted.isEmpty { self?.field.send(.paste(pasted)) }
    }
    keyBar.onHide = { [weak self] in self?.field.resignFirstResponder() }

    canvas.isAccessibilityElement = true
    canvas.accessibilityLabel = "Terminal"
    canvas.accessibilityTraits = .allowsDirectInteraction
    canvas.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(tapped)))
    canvas.addGestureRecognizer(UILongPressGestureRecognizer(target: self, action: #selector(pressed(_:))))
    scrollback.maximumNumberOfTouches = 1
    canvas.addGestureRecognizer(scrollback)
    applyMode()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    scroller.frame = bounds
    field.frame = CGRect(x: -2, y: bounds.height - 1, width: 1, height: 1)

    let grid = canvas.grid(fitting: bounds.size)
    if bounds.width > 0, bounds.height > 0, fitted.map({ $0 != grid }) ?? true {
      fitted = grid
      onFit(["columns": grid.columns, "rows": grid.rows])
    }
    fitZoom()
  }

  // MARK: Fed from the lane, in stream order

  func restore(_ snapshot: Data) {
    guard let screen, screen.restore(snapshot) else { return }
    layoutGrid()
  }

  func write(_ bytes: Data) {
    screen?.write(bytes)
    canvas.setNeedsDisplay()
    canvas.accessibilityValue = nil
  }

  func resize(columns: Int, rows: Int) {
    guard columns > 0, rows > 0 else { return }
    screen?.resize(columns: columns, rows: rows, cell: canvas.cell, scale: window?.screen.scale ?? 3)
    layoutGrid()
  }

  func text() -> String {
    screen?.text() ?? ""
  }

  func focus() {
    if accepting { field.becomeFirstResponder() }
  }

  func blur() {
    field.resignFirstResponder()
  }

  // MARK: Layout

  private func layoutGrid() {
    guard let screen else { return }
    let size = CGSize(
      width: CGFloat(screen.columns) * canvas.cell.width, height: CGFloat(screen.rows) * canvas.cell.height)
    let zoom = scroller.zoomScale
    scroller.zoomScale = 1
    canvas.frame = CGRect(origin: .zero, size: size)
    scroller.contentSize = size
    scroller.zoomScale = zoom
    fitZoom()
    canvas.setNeedsDisplay()
  }

  /// Watching, the owner's grid starts scaled to the width; typing, it is drawn at its own size.
  private func fitZoom() {
    guard canvas.bounds.width > 0, bounds.width > 0 else { return }
    let fit = min(1, bounds.width / canvas.bounds.width)
    scroller.minimumZoomScale = typing ? 1 : fit
    scroller.maximumZoomScale = typing ? 1 : 3
    if typing || scroller.zoomScale < fit {
      scroller.zoomScale = typing ? 1 : fit
    }
    centerCanvas()
  }

  private func centerCanvas() {
    let content = scroller.contentSize
    scroller.contentInset = UIEdgeInsets(
      top: 0, left: max(0, (bounds.width - content.width) / 2), bottom: 0,
      right: 0)
  }

  private func applyMode() {
    scroller.panGestureRecognizer.isEnabled = !typing
    scroller.pinchGestureRecognizer?.isEnabled = !typing
    scrollback.isEnabled = typing
    if typing { focus() } else { field.resignFirstResponder() }
    fitZoom()
  }

  func viewForZooming(in scrollView: UIScrollView) -> UIView? {
    canvas
  }

  func scrollViewDidZoom(_ scrollView: UIScrollView) {
    centerCanvas()
  }

  func scrollViewDidEndZooming(_ scrollView: UIScrollView, with view: UIView?, atScale scale: CGFloat) {
    // Redraw sharp at the zoom it settled on.
    canvas.contentScaleFactor = (window?.screen.scale ?? 3) * max(scale, 1)
    canvas.setNeedsDisplay()
  }

  // MARK: Gestures

  @objc private func tapped() {
    if typing { focus() }
  }

  @objc private func pressed(_ gesture: UILongPressGestureRecognizer) {
    guard gesture.state == .began, let presenter else { return }
    let sheet = UINavigationController(rootViewController: TerminalCopySheet(text: text(), font: canvas.font))
    sheet.sheetPresentationController?.detents = [.medium(), .large()]
    sheet.sheetPresentationController?.prefersGrabberVisible = true
    presenter.present(sheet, animated: true)
  }

  @objc private func scrollBack(_ gesture: UIPanGestureRecognizer) {
    guard let screen else { return }
    switch gesture.state {
    case .began:
      scrolled = 0
    case .changed:
      scrolled += gesture.translation(in: canvas).y
      gesture.setTranslation(.zero, in: canvas)
      let lines = Int(scrolled / canvas.cell.height)
      guard lines != 0 else { return }
      scrolled -= CGFloat(lines) * canvas.cell.height
      // Dragging down reads further back, as a scroll view does.
      if screen.tracksMouse || screen.isAlternateScreen {
        let cell = canvas.cellPosition(at: gesture.location(in: canvas))
        onInput(["parts": [TerminalInput.wheel(lines: -lines, column: cell.column, row: cell.row).part]])
      } else {
        screen.scroll(rows: -lines)
        canvas.setNeedsDisplay()
      }
    default:
      break
    }
  }

  private func send(_ input: TerminalInput) {
    screen?.scrollToBottom()
    canvas.setNeedsDisplay()
    onInput(["parts": [input.part]])
  }
}
