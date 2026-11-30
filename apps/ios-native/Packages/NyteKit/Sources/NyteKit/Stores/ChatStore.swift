import Foundation
import Observation

public struct ChatAttachment: Identifiable, Equatable, Sendable {
    public let id: String
    public let name: String
    public let mime: String
}

@MainActor
@Observable
public final class ChatStore {
    public let sessionID: String
    public let workspaceID: String?
    public private(set) var items: [ChatItem] = []
    public private(set) var isRunning = false
    public private(set) var waitingForAnswer = false
    public private(set) var isSending = false
    public private(set) var loaded = false
    public private(set) var addedLines = 0
    public private(set) var removedLines = 0
    public private(set) var errorMessage: String?
    public private(set) var pendingAsk: PendingAsk?
    public private(set) var isAnswering = false
    public private(set) var answerError: String?

    private let transport: NyteTransport
    private var eventTask: Task<Void, Never>?
    private var reloadTask: Task<Void, Never>?

    public init(sessionID: String, workspaceID: String?, transport: NyteTransport) {
        self.sessionID = sessionID
        self.workspaceID = workspaceID
        self.transport = transport
    }

    public func open() async {
        subscribe()
        do {
            _ = try await transport.request(
                "events.subscribe",
                payload: .object(["scopes": .array([.string("session/\(sessionID)")])])
            )
        } catch {
            errorMessage = error.localizedDescription
        }
        await reload()
    }

    public func close() {
        eventTask?.cancel()
        eventTask = nil
        reloadTask?.cancel()
        reloadTask = nil
        let transport = transport
        let scope = "session/\(sessionID)"
        Task {
            _ = try? await transport.request(
                "events.unsubscribe",
                payload: .object(["scopes": .array([.string(scope)])])
            )
        }
    }

    public func reload() async {
        do {
            let raw = try await transport.request(
                "head.read",
                payload: .object([
                    "session": .string(sessionID),
                    "head": .string("main"),
                    "window": .object(["tail": .number(120)]),
                ])
            )
            let tables = raw["tables"]
            items = TranscriptProjector.project(messages: tables?["messages"]?["upsert"]?.arrayValue ?? [])

            let head = tables?["heads"]?["upsert"]?.arrayValue?.first { $0["name"]?.stringValue == "main" }
            let activity = HeadActivity(execution: head?["execution"])
            isRunning = activity.mark == .working || activity.mark == .waiting
            waitingForAnswer = activity.mark == .waiting
            await readAsk(activity.waitingPart)

            let changes = tables?["changes"]?["upsert"]?.arrayValue ?? []
            addedLines = changes.reduce(0) { $0 + ($1["added"]?.intValue ?? 0) }
            removedLines = changes.reduce(0) { $0 + ($1["removed"]?.intValue ?? 0) }

            loaded = true
            errorMessage = nil
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    public func send(_ text: String, attachments: [ChatAttachment] = []) async {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty || !attachments.isEmpty else { return }
        isSending = true
        defer { isSending = false }

        let files = attachments.map { file in
            JSONValue.object([
                "kind": .string("file"),
                "blob": .string(file.id),
                "mime": .string(file.mime),
                "name": .string(file.name),
            ])
        }
        let content: JSONValue = files.isEmpty
            ? .string(trimmed)
            : .array((trimmed.isEmpty ? [] : [.object(["kind": .string("text"), "text": .string(trimmed)])]) + files)

        do {
            _ = try await transport.request(
                "head.send",
                payload: .object([
                    "session": .string(sessionID),
                    "head": .string("main"),
                    "content": content,
                ])
            )
            errorMessage = nil
            await reload()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    public func answer(_ answers: [[String]]) async {
        await act("answer", input: .object(["answers": .array(answers.map { .array($0.map(JSONValue.string)) })]))
    }

    public func skipAsk() async {
        await act("skip", input: .object([:]))
    }

    public func decide(_ decision: String) async {
        await act(decision, input: .object([:]))
    }

    public func saveSecret(_ value: String, days: Int?) async {
        guard case let .secret(part, _, _, _) = pendingAsk else { return }
        isAnswering = true
        defer { isAnswering = false }
        do {
            let request = JSONValue.object([
                "part": .string(part),
                "value": .string(value),
                "days": days.map { .number(Double($0)) } ?? .null,
            ])
            let text = String(decoding: try JSONEncoder().encode(request), as: UTF8.self)
            let outcome = try await transport.request(
                "session.command",
                payload: .object(["session": .string(sessionID), "name": .string("secret-save"), "text": .string(text)])
            )
            switch outcome["kind"]?.stringValue {
            case "failed": answerError = outcome["message"]?.stringValue ?? "The host could not save it."
            case "unknown": answerError = "This computer can't save secrets from a chat."
            default: answerError = nil
            }
        } catch {
            answerError = error.localizedDescription
        }
        await reload()
    }

    private func act(_ action: String, input: JSONValue) async {
        guard let part = pendingAsk?.part else { return }
        isAnswering = true
        defer { isAnswering = false }
        do {
            let outcome = try await transport.request(
                "part.act",
                payload: .object([
                    "session": .string(sessionID),
                    "part": .string(part),
                    "action": .string(action),
                    "input": input,
                ])
            )
            switch outcome["kind"]?.stringValue {
            case "ok": answerError = nil
            case "rejected": answerError = outcome["reason"]?.stringValue
            case "failed": answerError = outcome["message"]?.stringValue
            case "closed": answerError = "This was already answered."
            default: answerError = "The computer could not take this answer."
            }
        } catch {
            answerError = error.localizedDescription
        }
        await reload()
    }

    private func readAsk(_ part: String?) async {
        guard let part else {
            pendingAsk = nil
            return
        }
        guard let raw = try? await transport.request(
            "part.read",
            payload: .object(["session": .string(sessionID), "part": .string(part)])
        ) else { return }
        pendingAsk = raw["part"].flatMap(PendingAsk.decode(from:))
    }

    public func stop() async {
        do {
            _ = try await transport.request(
                "session.stop",
                payload: .object(["session": .string(sessionID)])
            )
            await reload()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    public func upload(data: Data, name: String, mime: String) async throws -> ChatAttachment {
        guard let workspaceID else {
            throw TransportError.unexpectedResponse("This chat has no folder to upload into.")
        }
        let blob = try await transport.upload(
            "files.upload",
            payload: .object(["workspace": .string(workspaceID)]),
            body: data
        )
        guard let id = blob.stringValue else {
            throw TransportError.unexpectedResponse("The host did not return the uploaded file.")
        }
        return ChatAttachment(id: id, name: name, mime: mime)
    }

    private func subscribe() {
        eventTask?.cancel()
        let scope = "session/\(sessionID)"
        eventTask = Task { [weak self, transport] in
            let stream = await transport.events()
            for await event in stream {
                guard let self else { return }
                if event.runtime?["scope"]?.stringValue == scope {
                    self.scheduleReload()
                }
            }
            guard !Task.isCancelled, let self else { return }
            Task { await self.open() }
        }
    }

    private func scheduleReload() {
        guard reloadTask == nil else { return }
        reloadTask = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(250))
            guard let self, !Task.isCancelled else { return }
            self.reloadTask = nil
            await self.reload()
        }
    }
}
