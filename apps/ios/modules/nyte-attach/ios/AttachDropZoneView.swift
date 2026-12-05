import ExpoModulesCore
import UIKit

/// A view around the composer that takes attachments: images, videos and files dropped on it from
/// another app, and the ones its field pastes (see `TextViewPasteHook`). It reports a hovering
/// drop so the composer can light up, says how many items are on their way as loading starts, and
/// hands over what it kept. It takes at most `room` items and forbids a drop while it can't
/// take any.
final class AttachDropZoneView: ExpoView, UIDropInteractionDelegate {
  let onDropHover = EventDispatcher()
  let onReceiving = EventDispatcher()
  let onReceive = EventDispatcher()

  /// How many more attachments the composer takes.
  var room = 0

  /// Whether the composer takes attachments at all now; not while it sends or dictates.
  var accepting = false

  private var hovering = false

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    addInteraction(UIDropInteraction(delegate: self))
  }

  /// Whether the field inside should hand a paste that holds attachments here.
  var takesPaste: Bool {
    accepting
  }

  /// Takes the attachments a paste in the field holds. The person chose Paste, so reading the
  /// pasteboard here doesn't ask them to allow it.
  func receivePaste(_ providers: [NSItemProvider]) {
    receive(providers)
  }

  func dropInteraction(_ interaction: UIDropInteraction, canHandle session: UIDropSession) -> Bool {
    session.items.contains { $0.itemProvider.attachmentType != nil }
  }

  func dropInteraction(_ interaction: UIDropInteraction, sessionDidUpdate session: UIDropSession) -> UIDropProposal {
    let open = accepting && room > 0
    setHovering(open)

    return UIDropProposal(operation: open ? .copy : .forbidden)
  }

  func dropInteraction(_ interaction: UIDropInteraction, sessionDidExit session: UIDropSession) {
    setHovering(false)
  }

  func dropInteraction(_ interaction: UIDropInteraction, sessionDidEnd session: UIDropSession) {
    setHovering(false)
  }

  func dropInteraction(_ interaction: UIDropInteraction, performDrop session: UIDropSession) {
    setHovering(false)
    receive(session.items.map(\.itemProvider))
  }

  private func receive(_ providers: [NSItemProvider]) {
    let attachments = providers.filter { $0.attachmentType != nil }.count
    onReceiving(["count": min(attachments, max(room, 0))])
    ItemIntake.receive(providers, room: room) { [weak self] intake in
      self?.onReceive(intake.record)
    }
  }

  private func setHovering(_ next: Bool) {
    guard next != hovering else { return }
    hovering = next
    onDropHover(["active": next])
  }
}
