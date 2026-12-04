import AppIntents
import Foundation

// Siri, Spotlight, Shortcuts and Action button entry points. `with-app-intents.cjs` copies this file
// into the app target, because an `AppShortcutsProvider` must live there. Each intent opens the app
// through one of its links, so the app decides what happens. The app writes recent chats and projects
// to `UserDefaults` (see `intent-catalog.ts`); these intents run in the app's process and read them.

private let catalogKey = "NyteIntentCatalog"

private struct NyteCatalog: Decodable {
  struct Chat: Decodable {
    let id: String
    let title: String
  }

  struct Project: Decodable {
    let id: String
    let name: String
  }

  struct Host: Decodable {
    let address: String
    let name: String
    let chats: [Chat]
    let projects: [Project]
  }

  let active: String?
  let hosts: [Host]

  static func load() -> NyteCatalog {
    guard
      let text = UserDefaults.standard.string(forKey: catalogKey),
      let catalog = try? JSONDecoder().decode(NyteCatalog.self, from: Data(text.utf8))
    else {
      return NyteCatalog(active: nil, hosts: [])
    }

    return catalog
  }

  var chats: [ChatEntity] {
    hosts.flatMap { host in
      host.chats.map { chat in
        ChatEntity(host: host.address, chat: chat.id, title: chat.title, hostName: host.name)
      }
    }
  }

  var projects: [ProjectEntity] {
    hosts.flatMap { host in
      host.projects.map { project in
        ProjectEntity(host: host.address, project: project.id, name: project.name, hostName: host.name)
      }
    }
  }
}

private enum NyteLink {
  enum Failure: Error {
    case invalid
  }

  /// `<scheme>://<path>`, with the variant's own scheme, which the config plugin writes to Info.plist.
  static func url(_ path: String, _ query: [URLQueryItem] = []) throws -> URL {
    let scheme = Bundle.main.object(forInfoDictionaryKey: "NyteURLScheme") as? String ?? "nyte"

    guard var components = URLComponents(string: "\(scheme)://\(path)") else { throw Failure.invalid }

    if !query.isEmpty {
      components.queryItems = query
    }

    guard let url = components.url else { throw Failure.invalid }

    return url
  }

  /// `host/<address>/<path>`: switches to the saved host at `address`, then opens `path`.
  static func host(_ address: String, _ path: String) -> String {
    "host/\(segment(address))/\(path)"
  }

  static func segment(_ text: String) -> String {
    text.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(CharacterSet(charactersIn: "/"))) ?? text
  }
}

/// Entity ids are `<host address>/<id>`, so a saved shortcut still opens after its chat leaves the recent list.
private func splitID(_ id: String) -> (host: String, item: String)? {
  guard let slash = id.firstIndex(of: "/") else { return nil }

  return (String(id[..<slash]), String(id[id.index(after: slash)...]))
}

struct ChatEntity: AppEntity {
  static let typeDisplayRepresentation: TypeDisplayRepresentation = "Chat"
  static let defaultQuery = ChatQuery()

  let id: String
  let host: String
  let chat: String
  let title: String
  let hostName: String

  init(host: String, chat: String, title: String, hostName: String) {
    self.id = "\(host)/\(chat)"
    self.host = host
    self.chat = chat
    self.title = title
    self.hostName = hostName
  }

  var displayRepresentation: DisplayRepresentation {
    DisplayRepresentation(title: "\(title)", subtitle: "\(hostName)")
  }
}

struct ChatQuery: EntityStringQuery {
  func entities(for identifiers: [ChatEntity.ID]) async throws -> [ChatEntity] {
    let chats = NyteCatalog.load().chats

    return identifiers.compactMap { id -> ChatEntity? in
      if let known = chats.first(where: { $0.id == id }) { return known }
      guard let parts = splitID(id) else { return nil }

      return ChatEntity(host: parts.host, chat: parts.item, title: "Chat", hostName: parts.host)
    }
  }

  func entities(matching string: String) async throws -> [ChatEntity] {
    NyteCatalog.load().chats.filter { $0.title.localizedCaseInsensitiveContains(string) }
  }

  func suggestedEntities() async throws -> [ChatEntity] {
    NyteCatalog.load().chats
  }
}

struct ProjectEntity: AppEntity {
  static let typeDisplayRepresentation: TypeDisplayRepresentation = "Project"
  static let defaultQuery = ProjectQuery()

  let id: String
  let host: String
  let project: String
  let name: String
  let hostName: String

  init(host: String, project: String, name: String, hostName: String) {
    self.id = "\(host)/\(project)"
    self.host = host
    self.project = project
    self.name = name
    self.hostName = hostName
  }

  var displayRepresentation: DisplayRepresentation {
    DisplayRepresentation(title: "\(name)", subtitle: "\(hostName)")
  }
}

struct ProjectQuery: EntityStringQuery {
  func entities(for identifiers: [ProjectEntity.ID]) async throws -> [ProjectEntity] {
    let projects = NyteCatalog.load().projects

    return identifiers.compactMap { id -> ProjectEntity? in
      if let known = projects.first(where: { $0.id == id }) { return known }
      guard let parts = splitID(id) else { return nil }

      return ProjectEntity(host: parts.host, project: parts.item, name: "Project", hostName: parts.host)
    }
  }

  func entities(matching string: String) async throws -> [ProjectEntity] {
    NyteCatalog.load().projects.filter { $0.name.localizedCaseInsensitiveContains(string) }
  }

  func suggestedEntities() async throws -> [ProjectEntity] {
    NyteCatalog.load().projects
  }
}

struct StartAgentIntent: AppIntent {
  static let title: LocalizedStringResource = "Start an Agent"
  static let description = IntentDescription("Opens New Agent in Nyte, in a project if you choose one.")

  @Parameter(title: "Project")
  var project: ProjectEntity?

  func perform() async throws -> some IntentResult & OpensIntent {
    let link: URL

    if let project {
      link = try NyteLink.url(NyteLink.host(project.host, "new"), [URLQueryItem(name: "project", value: project.project)])
    } else {
      link = try NyteLink.url("new")
    }

    return .result(opensIntent: OpenURLIntent(link))
  }
}

struct OpenChatIntent: AppIntent {
  static let title: LocalizedStringResource = "Open Chat"
  static let description = IntentDescription("Opens a recent Nyte chat on the Mac it belongs to.")

  @Parameter(title: "Chat")
  var chat: ChatEntity

  func perform() async throws -> some IntentResult & OpensIntent {
    let link = try NyteLink.url(NyteLink.host(chat.host, "chat/\(NyteLink.segment(chat.chat))"))

    return .result(opensIntent: OpenURLIntent(link))
  }
}

struct ShowActiveAgentsIntent: AppIntent {
  static let title: LocalizedStringResource = "Show Active Agents"
  static let description = IntentDescription("Opens the Inbox filtered to agents that are working, waiting on you or failed.")

  func perform() async throws -> some IntentResult & OpensIntent {
    let link = try NyteLink.url("", [URLQueryItem(name: "active", value: "1")])

    return .result(opensIntent: OpenURLIntent(link))
  }
}

struct NyteShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: StartAgentIntent(),
      phrases: [
        "Start an agent in \(.applicationName)",
        "New \(.applicationName) agent",
      ],
      shortTitle: "Start an Agent",
      systemImageName: "square.and.pencil"
    )
    AppShortcut(
      intent: OpenChatIntent(),
      phrases: [
        "Open a chat in \(.applicationName)",
        "Open a \(.applicationName) chat",
      ],
      shortTitle: "Open Chat",
      systemImageName: "bubble.left.and.bubble.right"
    )
    AppShortcut(
      intent: ShowActiveAgentsIntent(),
      phrases: [
        "Show active agents in \(.applicationName)",
        "What's running in \(.applicationName)",
      ],
      shortTitle: "Active Agents",
      systemImageName: "bolt.horizontal"
    )
  }
}
