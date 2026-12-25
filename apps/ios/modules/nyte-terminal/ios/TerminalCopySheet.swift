import UIKit

final class TerminalCopySheet: UIViewController {
  private let text: String
  private let font: UIFont
  private let textView = UITextView()
  private let card = UIView()
  private var sizing: NSKeyValueObservation?

  private static let margin: CGFloat = 16
  private static let padding: CGFloat = 12
  private static let radius: CGFloat = 22

  init(text: String, font: UIFont) {
    self.text = text
    self.font = font
    super.init(nibName: nil, bundle: nil)
  }

  required init?(coder: NSCoder) {
    nil
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    title = "Terminal Text"
    view.backgroundColor = TerminalPalette.page
    navigationItem.leftBarButtonItem = UIBarButtonItem(
      title: "Copy All", primaryAction: UIAction { [weak self] _ in self?.copyAll() })
    let done = UIBarButtonItem(
      systemItem: .done, primaryAction: UIAction { [weak self] _ in self?.dismiss(animated: true) })
    done.tintColor = TerminalPalette.accent
    navigationItem.rightBarButtonItem = done

    card.backgroundColor = TerminalPalette.card
    card.layer.cornerRadius = Self.radius
    card.layer.cornerCurve = .continuous
    card.isUserInteractionEnabled = false

    let inset = Self.margin + Self.padding
    textView.text = text
    textView.font = UIFontMetrics(forTextStyle: .body).scaledFont(for: font)
    textView.adjustsFontForContentSizeCategory = true
    textView.textColor = .label
    textView.tintColor = TerminalPalette.accent
    textView.backgroundColor = TerminalPalette.page
    textView.isEditable = false
    textView.isSelectable = true
    textView.dataDetectorTypes = .link
    textView.accessibilityLabel = "Terminal text"
    textView.textContainerInset = UIEdgeInsets(top: inset, left: inset, bottom: inset, right: inset)
    textView.translatesAutoresizingMaskIntoConstraints = false
    textView.insertSubview(card, at: 0)
    view.addSubview(textView)

    NSLayoutConstraint.activate([
      textView.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
      textView.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
      textView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
      textView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
    ])

    sizing = textView.observe(\.contentSize) { [weak self] _, _ in self?.layoutCard() }
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    guard !text.isEmpty else { return }
    textView.scrollRangeToVisible(NSRange(location: (text as NSString).length - 1, length: 1))
  }

  private func layoutCard() {
    let size = textView.contentSize
    card.frame = CGRect(
      x: Self.margin, y: Self.margin,
      width: max(0, size.width - Self.margin * 2), height: max(0, size.height - Self.margin * 2))
    textView.sendSubviewToBack(card)
  }

  private func copyAll() {
    UIPasteboard.general.string = text
    dismiss(animated: true)
  }
}
