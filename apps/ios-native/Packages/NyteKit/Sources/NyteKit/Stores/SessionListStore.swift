import Foundation
import Observation

public enum ConnectionStatus: Equatable, Sendable {
    case disconnected
    case connecting
    case connected(version: String, principal: Principal?)
    case failed(String)
}

@MainActor
@Observable
public final class SessionListStore {
    public private(set) var status: ConnectionStatus = .disconnected
    public private(set) var sessions: [SessionSummary] = []
    public private(set) var workspaces: [WorkspaceRef] = []
    public private(set) var tailscale: TailscaleStatus?
    public private(set) var loading = false
    public private(set) var errorMessage: String?
    public private(set) var refreshedAt: Date?

    public var isConnected: Bool {
        if case .connected = status { return true }
        return false
    }

    public var isReconnecting: Bool {
        if case .failed = status { return true }
        return reconnectAttempts > 0 && !isConnected
    }

    private let transport: NyteTransport
    private var eventTask: Task<Void, Never>?
    private var refreshTask: Task<Void, Never>?
    private var reconnectTask: Task<Void, Never>?
    private var reconnectAttempts = 0

    public init(transport: NyteTransport) {
        self.transport = transport
    }

    public func start() async {
        guard status != .connecting else { return }
        status = .connecting
        errorMessage = nil
        do {
            _ = try await transport.connect()
            let version: ServerVersion = try await transport.requestDecoded("server.version")
            let principal: Principal? = try? await transport.requestDecoded("server.whoami")
            tailscale = try? await transport.requestDecoded("server.tailscale.status")
            status = .connected(version: version.version, principal: principal)

            reconnectAttempts = 0
            subscribeToEvents()
            _ = try? await transport.request("events.subscribe", payload: .object(["scopes": .array([.string("host")])]))
            await refresh()
        } catch {
            status = .failed(error.localizedDescription)
            errorMessage = error.localizedDescription
            scheduleReconnect()
        }
    }

    public func stop() async {
        reconnectTask?.cancel()
        reconnectTask = nil
        eventTask?.cancel()
        eventTask = nil
        refreshTask?.cancel()
        refreshTask = nil
        await transport.disconnect()
        status = .disconnected
    }

    public func refresh() async {
        loading = true
        defer { loading = false }
        do {
            let rawWorkspaces = try await transport.request("workspaces.list", payload: .object([:]))
            workspaces = (rawWorkspaces.arrayValue ?? []).compactMap(WorkspaceRef.decode(from:))
            let byID = Dictionary(workspaces.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })

            let raw = try await transport.request("sessions.list", payload: .object(["parents": .object(["kind": .string("roots")])]))
            sessions = (raw["items"]?.arrayValue ?? []).compactMap { SessionSummary.decode(from: $0, workspaces: byID) }
            refreshedAt = Date()
            errorMessage = nil
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    public func startSession(prompt: String, workspaceID: String?) async throws -> String {
        let sessionID = UUID().uuidString.lowercased()
        var payload: [String: JSONValue] = [
            "id": .string(sessionID),
            "content": .string(prompt),
        ]
        if let workspaceID {
            payload["workspace"] = .string(workspaceID)
        }
        _ = try await transport.request("sessions.start", payload: .object(payload))
        await refresh()
        return sessionID
    }

    public func togglePin(_ session: SessionSummary) async {
        await update(session, patch: ["pinned": .bool(!session.pinned)])
    }

    public func archive(_ session: SessionSummary) async {
        await update(session, patch: ["archived": .bool(true)])
    }

    private func update(_ session: SessionSummary, patch: [String: JSONValue]) async {
        do {
            _ = try await transport.request(
                "session.update",
                payload: .object(["session": .string(session.id), "patch": .object(patch)])
            )
        } catch {
            errorMessage = error.localizedDescription
        }
        await refresh()
    }

    private func subscribeToEvents() {
        eventTask?.cancel()
        eventTask = Task { [weak self, transport] in
            let stream = await transport.events()
            for await event in stream {
                guard let self else { return }
                if let ts = event.tailscale {
                    self.tailscale = ts
                }
                if let runtime = event.runtime,
                   runtime["scope"]?.stringValue == "host",
                   runtime["kind"]?.stringValue == "change" {
                    self.scheduleRefresh()
                }
            }
            guard !Task.isCancelled, let self else { return }
            self.status = .failed("Lost the connection to this computer.")
            self.scheduleReconnect()
        }
    }

    private func scheduleReconnect() {
        guard reconnectTask == nil else { return }
        let delay = min(30.0, pow(2.0, Double(reconnectAttempts)))
        reconnectAttempts += 1
        reconnectTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(delay))
            guard let self, !Task.isCancelled else { return }
            self.reconnectTask = nil
            await self.start()
        }
    }

    private func scheduleRefresh() {
        guard refreshTask == nil else { return }
        refreshTask = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(300))
            guard let self, !Task.isCancelled else { return }
            self.refreshTask = nil
            await self.refresh()
        }
    }
}
