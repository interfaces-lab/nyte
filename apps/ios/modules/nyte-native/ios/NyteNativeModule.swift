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
  KeyCommand(event: "palettePrevious", title: "Previous Result", input: UIKeyCommand.inputUpArrow, modifiers: []),
  KeyCommand(event: "paletteNext", title: "Next Result", input: UIKeyCommand.inputDownArrow, modifiers: []),
]

public final class NyteNativeModule: Module {
  private var observer: NSObjectProtocol?
  private var windowObserver: NSObjectProtocol?
  private var desiredEvents: [String] = []
  private var installed: [UIKeyCommand] = []
  private weak var owner: UIViewController?

  public func definition() -> ModuleDefinition {
    Name("NyteNative")

    Events("onKeyCommand")

    View(SidebarBackdropView.self) {
      Prop("progress") { (view: SidebarBackdropView, progress: Double) in
        view.setProgress(progress)
      }
      Prop("appearance") { (view: SidebarBackdropView, appearance: String) in
        view.setAppearance(appearance)
      }
    }

    View(ScrollEdgeView.self) {
      Prop("edge") { (view: ScrollEdgeView, edge: String) in
        view.setEdge(edge)
      }
      Prop("effect") { (view: ScrollEdgeView, effect: Bool?) in
        view.setEffect(effect ?? true)
      }
    }

    OnCreate { [self] in
      self.appContext?.constants = LaunchConstants()
      self.observer = NotificationCenter.default.addObserver(
        forName: keyCommandPressed, object: nil, queue: .main
      ) { [weak self] notification in
        guard let sent = notification.object as? UIKeyCommand,
          let input = sent.input,
          let command = keyCommands.first(where: { $0.input == input && $0.modifiers == sent.modifierFlags })
        else { return }
        self?.sendEvent("onKeyCommand", ["command": command.event])
      }
      self.windowObserver = NotificationCenter.default.addObserver(
        forName: UIWindow.didBecomeKeyNotification, object: nil, queue: .main
      ) { [weak self] _ in
        guard let self, self.owner == nil, !self.desiredEvents.isEmpty else { return }
        self.install(self.desiredEvents)
      }
    }

    OnDestroy { [self] in
      let observer = self.observer
      let windowObserver = self.windowObserver
      self.observer = nil
      self.windowObserver = nil
      if let observer {
        NotificationCenter.default.removeObserver(observer)
      }
      if let windowObserver {
        NotificationCenter.default.removeObserver(windowObserver)
      }
      DispatchQueue.main.async { [weak self] in
        guard let self else { return }
        self.installed.forEach { self.owner?.removeKeyCommand($0) }
        self.installed.removeAll()
        self.owner = nil
      }
    }

    Function("cachedHostFile") { (key: String, name: String) -> String? in
      HostFileCache.kept(key: key, name: name)?.absoluteString
    }

    Function("rememberUpload") { (source: URL, key: String, name: String, size: Int) in
      HostFileCache.rememberUpload(source, key: key, name: name, size: size)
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

    Function("setKeyCommands") { [self] (events: [String]) in
      DispatchQueue.main.async { [weak self] in
        self?.install(events)
      }
    }
  }

  private func install(_ events: [String]) {
    desiredEvents = events
    installed.forEach { owner?.removeKeyCommand($0) }
    owner = UIApplication.shared.connectedScenes
      .compactMap { ($0 as? UIWindowScene)?.keyWindow?.rootViewController }
      .first
    guard let owner else {
      installed.removeAll()
      return
    }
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
    installed.forEach { owner.addKeyCommand($0) }
  }
}

@MainActor
private enum Haptics {
  static let light = UIImpactFeedbackGenerator(style: .light)
  static let medium = UIImpactFeedbackGenerator(style: .medium)
  static let rigid = UIImpactFeedbackGenerator(style: .rigid)
  static let selection = UISelectionFeedbackGenerator()
  static let notification = UINotificationFeedbackGenerator()
}

@MainActor
private func playHaptic(_ kind: String) {
  switch kind {
  case "light":
    Haptics.light.impactOccurred()
  case "medium":
    Haptics.medium.impactOccurred()
  case "rigid":
    Haptics.rigid.impactOccurred()
  case "selection":
    Haptics.selection.selectionChanged()
  case "success":
    Haptics.notification.notificationOccurred(.success)
  case "warning":
    Haptics.notification.notificationOccurred(.warning)
  case "error":
    Haptics.notification.notificationOccurred(.error)
  default:
    return
  }
}

extension UIViewController {
  @objc func nytePerformKeyCommand(_ sender: UIKeyCommand) {
    NotificationCenter.default.post(name: keyCommandPressed, object: sender)
  }
}
