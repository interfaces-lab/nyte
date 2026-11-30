import Foundation
import NyteKit
import Observation
import SwiftUI

enum InterfaceAppearance: String, CaseIterable, Identifiable {
    case auto = "Auto"
    case light = "Light"
    case dark = "Dark"

    var id: String { rawValue }

    var colorScheme: ColorScheme? {
        switch self {
        case .auto: nil
        case .light: .light
        case .dark: .dark
        }
    }
}

enum MarkdownThemeChoice: String, CaseIterable, Identifiable {
    case nyteWarm = "Nyte Warm"
    case system = "System"

    var id: String { rawValue }
}

@MainActor
@Observable
final class AppSettings {
    var appearance: InterfaceAppearance {
        didSet { UserDefaults.standard.set(appearance.rawValue, forKey: "nyte.appearance") }
    }
    var markdownTheme: MarkdownThemeChoice {
        didSet { UserDefaults.standard.set(markdownTheme.rawValue, forKey: "nyte.markdownTheme") }
    }

    init() {
        let rawAppearance = UserDefaults.standard.string(forKey: "nyte.appearance") ?? InterfaceAppearance.auto.rawValue
        appearance = InterfaceAppearance(rawValue: rawAppearance) ?? .auto

        let rawTheme = UserDefaults.standard.string(forKey: "nyte.markdownTheme") ?? MarkdownThemeChoice.nyteWarm.rawValue
        markdownTheme = MarkdownThemeChoice(rawValue: rawTheme) ?? .nyteWarm

    }
}

@MainActor
@Observable
final class HostManager {
    private(set) var hosts: [HostConnection] = []
    private(set) var activeHostID: String?
    private(set) var transports: [String: NyteTransport] = [:]
    private(set) var stores: [String: SessionListStore] = [:]

    var activeHost: HostConnection? {
        guard let activeHostID else { return hosts.first }
        return hosts.first(where: { $0.id == activeHostID }) ?? hosts.first
    }

    var activeStore: SessionListStore? {
        guard let id = activeHost?.id else { return nil }
        return stores[id]
    }

    init() {
        let registry = KeychainStore.loadRegistry()
        hosts = registry.hosts
        activeHostID = registry.activeHostID ?? registry.hosts.first?.id
        for host in hosts {
            attach(host)
        }
    }

    func store(for host: HostConnection) -> SessionListStore? {
        stores[host.id]
    }

    func connect(to connection: HostConnection) async throws {
        let candidate = NyteTransport(baseURL: connection.url)
        do {
            _ = try await candidate.connect()
            let _: ServerVersion = try await candidate.requestDecoded("server.version")
        } catch {
            await candidate.disconnect()
            throw error
        }

        if let existingStore = stores[connection.id] {
            await existingStore.stop()
        }

        if let idx = hosts.firstIndex(where: { $0.id == connection.id }) {
            hosts[idx] = connection
        } else {
            hosts.append(connection)
        }

        activeHostID = connection.id
        transports[connection.id] = candidate
        let store = SessionListStore(transport: candidate)
        stores[connection.id] = store

        try persist()
        await store.start()
    }

    func selectHost(_ host: HostConnection) {
        guard hosts.contains(where: { $0.id == host.id }) else { return }
        activeHostID = host.id
        try? persist()
        if let store = stores[host.id], case .disconnected = store.status {
            Task { await store.start() }
        }
    }

    func disconnect(host: HostConnection) async {
        if let store = stores[host.id] {
            await store.stop()
        }
        stores.removeValue(forKey: host.id)
        transports.removeValue(forKey: host.id)
        hosts.removeAll { $0.id == host.id }

        if activeHostID == host.id {
            activeHostID = hosts.first?.id
        }

        if hosts.isEmpty {
            KeychainStore.deleteAll()
        } else {
            try? persist()
        }
    }

    func makeChatStore(session: SessionSummary, hostID: String) -> ChatStore? {
        guard let transport = transports[hostID] else { return nil }
        return ChatStore(sessionID: session.id, workspaceID: session.workspaceID, transport: transport)
    }

    func reconnectDropped() {
        for store in stores.values {
            switch store.status {
            case .failed, .disconnected:
                Task { await store.start() }
            case .connecting, .connected:
                continue
            }
        }
    }

    private func attach(_ connection: HostConnection) {
        let transport = NyteTransport(baseURL: connection.url)
        let store = SessionListStore(transport: transport)
        transports[connection.id] = transport
        stores[connection.id] = store
        Task { await store.start() }
    }

    private func persist() throws {
        try KeychainStore.saveRegistry(SavedHostRegistry(hosts: hosts, activeHostID: activeHostID))
    }
}
