import ExpoModulesCore
import UIKit

final class AttachDropZoneView: ExpoView, UIDropInteractionDelegate {
  let onDropHover = EventDispatcher()
  let onReceiving = EventDispatcher()
  let onReceive = EventDispatcher()

  var room = 0

  var accepting = false

  private var hovering = false

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    addInteraction(UIDropInteraction(delegate: self))
  }

  var takesPaste: Bool {
    accepting
  }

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
