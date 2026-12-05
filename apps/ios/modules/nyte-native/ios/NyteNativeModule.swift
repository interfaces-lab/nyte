import ExpoModulesCore
import UIKit

private let keyCommandPressed = Notification.Name("NyteNativeKeyCommandPressed")

private struct KeyCommand {
  let event: String
  let title: String
  let input: String
  let modifiers: UIKeyModifierFlags
}

private let keyCommands = [
  KeyCommand(event: "newAgent", title: "New Agent", input: "n", modifiers: .command),
  KeyCommand(event: "palette", title: "Command Palette", input: "k", modifiers: .command),
  KeyCommand(event: "send", title: "Send", input: "\r", modifiers: .command),
  KeyCommand(event: "stop", title: "Stop Agent", input: UIKeyCommand.inputEscape, modifiers: []),
  KeyCommand(event: "stop", title: "Stop Agent", input: ".", modifiers: .command),
  KeyCommand(event: "back", title: "Back", input: "[", modifiers: .command),
]

public final class NyteNativeModule: Module {
  private var observer: NSObjectProtocol?
  private var installed: [UIKeyCommand] = []
  private weak var owner: UIViewController?

  public func definition() -> ModuleDefinition {
    Name("NyteNative")

    Events("onKeyCommand")

    OnCreate {
      self.observer = NotificationCenter.default.addObserver(
        forName: keyCommandPressed, object: nil, queue: .main
      ) { [weak self] notification in
        guard let input = notification.object as? String,
          let command = keyCommands.first(where: { $0.input == input })
        else { return }
        self?.sendEvent("onKeyCommand", ["command": command.event])
      }
    }

    OnDestroy {
      if let observer = self.observer {
        NotificationCenter.default.removeObserver(observer)
      }
      DispatchQueue.main.async { [installed = self.installed, owner = self.owner] in
        installed.forEach { owner?.removeKeyCommand($0) }
      }
    }

    Function("cachedHostFile") { (key: String, name: String) -> String? in
      HostFileCache.kept(key: key, name: name)?.absoluteString
    }

    Function("startHostFile") { (key: String, name: String) throws -> String in
      try HostFileCache.start(key: key, name: name).absoluteString
    }

    AsyncFunction("appendHostFile") { (partial: URL, bytes: Data) throws in
      try HostFileCache.append(partial, bytes)
    }

    Function("commitHostFile") { (partial: URL, name: String) throws -> String in
      try HostFileCache.commit(partial, name: name).absoluteString
    }

    Function("discardHostFile") { (partial: URL) in
      HostFileCache.discard(partial)
    }

    AsyncFunction("cachedImage") { (file: URL, maxPixels: Int) throws -> [String: Any] in
      try HostFileCache.image(file, maxPixels: maxPixels)
    }

    Function("haptic") { (kind: String) in
      DispatchQueue.main.async {
        playHaptic(kind)
      }
    }

    Function("setKeyCommands") { (events: [String]) in
      DispatchQueue.main.async { [weak self] in
        self?.install(events)
      }
    }
  }

  private func install(_ events: [String]) {
    installed.forEach { owner?.removeKeyCommand($0) }
    owner = UIApplication.shared.connectedScenes
      .compactMap { ($0 as? UIWindowScene)?.keyWindow?.rootViewController }
      .first
    installed = keyCommands.filter { events.contains($0.event) }.map { command in
      let keyCommand = UIKeyCommand(
        title: command.title,
        action: #selector(UIViewController.nytePerformKeyCommand(_:)),
        input: command.input,
        modifierFlags: command.modifiers
      )
      keyCommand.discoverabilityTitle = command.title
      keyCommand.wantsPriorityOverSystemBehavior = true
      return keyCommand
    }
    installed.forEach { owner?.addKeyCommand($0) }
  }
}

private func playHaptic(_ kind: String) {
  switch kind {
  case "light":
    UIImpactFeedbackGenerator(style: .light).impactOccurred()
  case "medium":
    UIImpactFeedbackGenerator(style: .medium).impactOccurred()
  case "rigid":
    UIImpactFeedbackGenerator(style: .rigid).impactOccurred()
  case "selection":
    UISelectionFeedbackGenerator().selectionChanged()
  case "success":
    UINotificationFeedbackGenerator().notificationOccurred(.success)
  case "warning":
    UINotificationFeedbackGenerator().notificationOccurred(.warning)
  case "error":
    UINotificationFeedbackGenerator().notificationOccurred(.error)
  default:
    return
  }
}

extension UIViewController {
  @objc func nytePerformKeyCommand(_ sender: UIKeyCommand) {
    NotificationCenter.default.post(name: keyCommandPressed, object: sender.input)
  }
}
