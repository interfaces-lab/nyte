import UIKit

/// The terminal's text in a sheet, to select and copy any part of it, with its links tappable.
final class TerminalCopySheet: UIViewController {
  private let text: String
  private let font: UIFont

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
    view.backgroundColor = .systemBackground
    navigationItem.leftBarButtonItem = UIBarButtonItem(
      title: "Copy All", primaryAction: UIAction { [weak self] _ in self?.copyAll() })
    navigationItem.rightBarButtonItem = UIBarButtonItem(
      systemItem: .done, primaryAction: UIAction { [weak self] _ in self?.dismiss(animated: true) })

    let textView = UITextView()
    textView.text = text
    textView.font = UIFontMetrics(forTextStyle: .body).scaledFont(for: font)
    textView.adjustsFontForContentSizeCategory = true
    textView.textColor = .label
    textView.backgroundColor = .systemBackground
    textView.isEditable = false
    textView.isSelectable = true
    textView.dataDetectorTypes = .link
    textView.accessibilityLabel = "Terminal text"
    textView.textContainerInset = UIEdgeInsets(top: 16, left: 12, bottom: 16, right: 12)
    textView.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(textView)

    NSLayoutConstraint.activate([
      textView.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
      textView.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
      textView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
      textView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
    ])
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    // Open on the newest output, as the terminal shows it.
    guard let textView = view.subviews.first as? UITextView, !text.isEmpty else { return }
    textView.scrollRangeToVisible(NSRange(location: (text as NSString).length - 1, length: 1))
  }

  private func copyAll() {
    UIPasteboard.general.string = text
    dismiss(animated: true)
  }
}
