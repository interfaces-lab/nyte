import Foundation

public enum SessionStatusMark: Equatable, Hashable, Sendable {
    case idle
    case working
    case waiting
    case failed
}

public struct WorkspaceRef: Equatable, Hashable, Sendable {
    public let id: String
    public let name: String
    public let path: String?
    public let branch: String?

    public static func decode(from value: JSONValue) -> WorkspaceRef? {
        guard let id = value["id"]?.stringValue else { return nil }
        let path = value["target"]?["path"]?.stringValue
        let name = path.map { URL(fileURLWithPath: $0).lastPathComponent } ?? "Workspace"
        return WorkspaceRef(
            id: id,
            name: name,
            path: path.map(abbreviateHomePath),
            branch: value["isolation"]?["branch"]?.stringValue
        )
    }
}

public struct SessionSummary: Identifiable, Equatable, Hashable, Sendable {
    public let id: String
    public let name: String
    public let workspaceID: String?
    public let workspaceName: String
    public let workspacePath: String?
    public let branch: String?
    public let pinned: Bool
    public let archived: Bool
    public let unread: Bool
    public let mark: SessionStatusMark
    public let status: String
    public let lastActivityAt: Date
    public let runStartedAt: Date?

    public var running: Bool { mark == .working }
    public var needsInput: Bool { mark == .waiting }
    public var hasFailed: Bool { mark == .failed }
    public var needsAttention: Bool { needsInput || hasFailed }

    public init(
        id: String,
        name: String,
        workspaceID: String? = nil,
        workspaceName: String = "Workspace",
        workspacePath: String? = nil,
        branch: String? = nil,
        pinned: Bool = false,
        archived: Bool = false,
        unread: Bool = false,
        mark: SessionStatusMark = .idle,
        status: String = "Done",
        lastActivityAt: Date = Date(),
        runStartedAt: Date? = nil
    ) {
        self.id = id
        self.name = name
        self.workspaceID = workspaceID
        self.workspaceName = workspaceName
        self.workspacePath = workspacePath
        self.branch = branch
        self.pinned = pinned
        self.archived = archived
        self.unread = unread
        self.mark = mark
        self.status = status
        self.lastActivityAt = lastActivityAt
        self.runStartedAt = runStartedAt
    }

    public static func decode(from value: JSONValue, workspaces: [String: WorkspaceRef]) -> SessionSummary? {
        guard let id = value["id"]?.stringValue else { return nil }
        let rawName = value["name"]?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let workspaceID = value["workspace"]?.stringValue
        let workspace = workspaceID.flatMap { workspaces[$0] }

        let heads = value["heads"]?.arrayValue ?? []
        let head = heads.first { $0["name"]?.stringValue == "main" } ?? heads.first
        let activity = HeadActivity(execution: head?["execution"], waitingInBackground: head?["background"]?["waiting"]?.intValue ?? 0)

        return SessionSummary(
            id: id,
            name: rawName.isEmpty ? "New chat" : rawName,
            workspaceID: workspaceID,
            workspaceName: workspace?.name ?? "Workspace",
            workspacePath: workspace?.path,
            branch: workspace?.branch,
            pinned: value["pinned"]?.boolValue ?? false,
            archived: value["archived"]?.boolValue ?? false,
            unread: head?["unread"]?.boolValue ?? false,
            mark: activity.mark,
            status: activity.status,
            lastActivityAt: milliseconds(value["lastActivityAt"] ?? value["createdAt"]) ?? Date(),
            runStartedAt: milliseconds(head?["execution"]?["run"]?["startedAt"])
        )
    }
}

public struct HeadActivity: Equatable, Sendable {
    public let mark: SessionStatusMark
    public let status: String
    public let waitingPart: String?

    public init(execution: JSONValue?, waitingInBackground: Int = 0) {
        let kind = execution?["kind"]?.stringValue
        let waitsOn = execution?["on"]
        switch kind {
        case "waiting" where waitsOn?["kind"]?.stringValue == "part":
            mark = .waiting
            status = "Needs your answer"
            waitingPart = waitsOn?["part"]?.stringValue
        case "live", "waiting":
            mark = waitingInBackground > 0 ? .waiting : .working
            status = waitingInBackground > 0 ? "Needs your answer" : "Working"
            waitingPart = nil
        case "retrying":
            mark = .working
            status = execution?["reason"]?.stringValue ?? "Retrying"
            waitingPart = nil
        default:
            let end = execution?["lastRun"]?["end"]
            switch end?["kind"]?.stringValue {
            case "failed":
                mark = .failed
                status = end?["failure"]?["message"]?.stringValue ?? "Run failed"
            case "stopped":
                mark = .idle
                status = "Stopped"
            default:
                mark = waitingInBackground > 0 ? .waiting : .idle
                status = waitingInBackground > 0 ? "Needs your answer" : "Done"
            }
            waitingPart = nil
        }
    }
}

private func milliseconds(_ value: JSONValue?) -> Date? {
    guard case let .number(ms) = value else { return nil }
    return Date(timeIntervalSince1970: ms / 1000)
}

private func abbreviateHomePath(_ path: String) -> String {
    let parts = path.split(separator: "/", omittingEmptySubsequences: true)
    guard path.hasPrefix("/Users/"), parts.count >= 2 else { return path }
    let tail = parts.dropFirst(2).joined(separator: "/")
    return tail.isEmpty ? "~" : "~/\(tail)"
}

public enum ChatItemKind: Equatable, Sendable {
    case user(text: String)
    case assistantMarkdown(text: String, streaming: Bool)
    case reasoning(text: String)
    case tool(name: String, summary: String, settled: Bool, failed: Bool, output: String?)
}

public struct ChatItem: Identifiable, Equatable, Sendable {
    public let id: String
    public var kind: ChatItemKind
    public let createdAt: Date?

    public init(id: String, kind: ChatItemKind, createdAt: Date? = nil) {
        self.id = id
        self.kind = kind
        self.createdAt = createdAt
    }
}

public enum TranscriptProjector {
    public static func project(messages: [JSONValue], streamedText: [String: String] = [:]) -> [ChatItem] {
        messages
            .sorted { ($0["at"]?.intValue ?? 0) < ($1["at"]?.intValue ?? 0) }
            .compactMap { project(message: $0, streamedText: streamedText) }
    }

    private static func project(message raw: JSONValue, streamedText: [String: String]) -> ChatItem? {
        guard let id = raw["id"]?.stringValue else { return nil }
        let createdAt = raw["at"]?.intValue.map { Date(timeIntervalSince1970: Double($0) / 1000.0) }

        if raw["kind"]?.stringValue == "user" {
            let text = extractUserText(from: raw["content"])
            return text.isEmpty ? nil : ChatItem(id: id, kind: .user(text: text), createdAt: createdAt)
        }

        guard raw["kind"]?.stringValue == "part" else { return nil }
        let partID = raw["part"]?.stringValue ?? id
        let state = raw["state"] ?? .null
        let live = raw["status"]?["kind"]?.stringValue != "settled"

        switch raw["partKind"]?.stringValue {
        case "text":
            let body = streamedText[partID] ?? state["markdown"]?.stringValue ?? ""
            guard !body.isEmpty || live else { return nil }
            return ChatItem(id: partID, kind: .assistantMarkdown(text: body, streaming: live), createdAt: createdAt)

        case "thinking":
            let body = streamedText[partID] ?? state["markdown"]?.stringValue ?? ""
            return body.isEmpty ? nil : ChatItem(id: partID, kind: .reasoning(text: body), createdAt: createdAt)

        case "tool":
            let name = state["name"]?.stringValue ?? "tool"
            let outcome = state["outcome"]
            let outcomeKind = outcome?["kind"]?.stringValue
            return ChatItem(
                id: partID,
                kind: .tool(
                    name: name,
                    summary: toolSummary(name: name, args: state["args"]),
                    settled: state["phase"]?.stringValue == "settled",
                    failed: outcomeKind == "failed" || outcomeKind == "rejected",
                    output: toolOutput(outcome)
                ),
                createdAt: createdAt
            )

        default:
            return nil
        }
    }

    private static func extractUserText(from content: JSONValue?) -> String {
        guard let content else { return "" }
        if let text = content.stringValue {
            return text
        }
        return (content.arrayValue ?? []).compactMap { part in
            switch part["kind"]?.stringValue {
            case "text": part["text"]?.stringValue
            case "file": part["name"]?.stringValue.map { "Attached \($0)" }
            default: nil
            }
        }.joined(separator: "\n")
    }

    private static func toolOutput(_ outcome: JSONValue?) -> String? {
        switch outcome?["kind"]?.stringValue {
        case "ok":
            let text = (outcome?["content"]?.arrayValue ?? [])
                .compactMap { $0["text"]?.stringValue }
                .joined(separator: "\n")
            return text.isEmpty ? outcome?["output"]?.stringValue : text
        case "failed":
            return outcome?["message"]?.stringValue
        case "rejected":
            return outcome?["reason"]?.stringValue
        default:
            return nil
        }
    }

    private static func toolSummary(name: String, args: JSONValue?) -> String {
        args?["description"]?.stringValue
            ?? args?["command"]?.stringValue
            ?? args?["path"]?.stringValue
            ?? args?["query"]?.stringValue
            ?? name
    }
}
