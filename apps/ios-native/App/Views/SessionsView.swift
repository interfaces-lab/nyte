import NyteKit
import SwiftUI
import UIKit

struct SessionRoute: Hashable {
    let hostID: String
    let hostName: String
    let session: SessionSummary
}

enum SessionFilterMode: String, CaseIterable {
    case all = "All Chats"
    case attention = "Needs You"
    case working = "Working"
    case pinned = "Pinned"

    func includes(_ session: SessionSummary) -> Bool {
        switch self {
        case .all: true
        case .attention: session.needsAttention
        case .working: session.running
        case .pinned: session.pinned
        }
    }
}

private enum HostFilter: Hashable {
    case all
    case online
}

struct SessionsView: View {
    @Environment(HostManager.self) private var hostManager
    @Environment(\.colorScheme) private var colorScheme

    @State private var navigationPath: [SessionRoute] = []
    @State private var filterMode: SessionFilterMode = .all
    @State private var hostFilter: HostFilter = .all
    @State private var showSettings = false
    @State private var showSwitcher = false
    @State private var showCommands = false
    @State private var pairStart: PairStart?
    @State private var pullDistance: CGFloat = 0
    @State private var pullArmed = false

    private static let pullThreshold: CGFloat = 72

    private var activeHost: HostConnection? {
        hostManager.activeHost
    }

    private var activeStore: SessionListStore? {
        hostManager.activeStore
    }

    private var visibleHosts: [HostConnection] {
        hostManager.hosts.filter { host in
            hostFilter == .all || hostManager.store(for: host)?.isConnected == true
        }
    }

    var body: some View {
        NavigationStack(path: $navigationPath) {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    topBar

                    ForEach(visibleHosts) { host in
                        if let store = hostManager.store(for: host) {
                            hostSection(host: host, store: store)
                        }
                    }

                    if visibleHosts.isEmpty {
                        Text("None of your computers are online.")
                            .font(NyteType.description)
                            .foregroundStyle(NyteColors.muted(colorScheme))
                            .frame(maxWidth: .infinity)
                            .padding(.top, 48)
                    }

                    Spacer(minLength: 32)
                }
                .padding(.horizontal, NyteGrid.outerMargin)
            }
            .background(alignment: .top) {
                PullHint(progress: min(1, pullDistance / Self.pullThreshold))
                    .padding(.horizontal, NyteGrid.outerMargin)
                    .padding(.top, 8)
            }
            .onScrollGeometryChange(for: CGFloat.self) { geometry in
                -(geometry.contentOffset.y + geometry.contentInsets.top)
            } action: { _, distance in
                pullDistance = max(0, distance)
                if distance > Self.pullThreshold, !pullArmed {
                    pullArmed = true
                    UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                }
            }
            .onScrollPhaseChange { old, new in
                guard old == .interacting, new != .interacting else { return }
                if pullArmed, pullDistance > Self.pullThreshold * 0.6 {
                    showCommands = true
                }
                pullArmed = false
            }
            .background(NyteColors.background(colorScheme).ignoresSafeArea())
            .safeAreaInset(edge: .top, spacing: 0) {
                if activeStore?.isReconnecting == true {
                    TailscaleWarning()
                }
            }
            .safeAreaInset(edge: .bottom) {
                bottomDock
            }
            .overlay {
                if showCommands {
                    CommandMenu(
                        onOpenChat: { route in
                            showCommands = false
                            navigationPath = [route]
                        },
                        onOpenSwitcher: {
                            showCommands = false
                            showSwitcher = true
                        },
                        onPair: {
                            showCommands = false
                            pairStart = .choose
                        },
                        onSettings: {
                            showCommands = false
                            showSettings = true
                        },
                        onDismiss: { showCommands = false }
                    )
                    .transition(.opacity)
                }
            }
            .animation(.easeOut(duration: 0.2), value: showCommands)
            .replacesNavigationBar()
            .navigationDestination(for: SessionRoute.self) { route in
                let session = hostManager.hosts.first { $0.id == route.hostID }
                    .flatMap { hostManager.store(for: $0) }?
                    .sessions.first { $0.id == route.session.id } ?? route.session
                if let chatStore = hostManager.makeChatStore(session: route.session, hostID: route.hostID) {
                    ChatView(
                        hostName: route.hostName,
                        session: session,
                        store: chatStore,
                        onOpenSwitcher: { showSwitcher = true }
                    )
                    .id("\(route.hostID)-\(route.session.id)")
                }
            }
            .sheet(isPresented: $showSettings) {
                SettingsView()
            }
            .sheet(item: $pairStart) { start in
                PairHostModalSheet(start: start)
            }
            .fullScreenCover(isPresented: $showSwitcher) {
                MultitaskSwitcherView(
                    activeRoute: navigationPath.last,
                    onSelect: { route in
                        showSwitcher = false
                        navigationPath = [route]
                    }
                )
            }
        }
    }

    private var topBar: some View {
        HStack(spacing: NyteGrid.controlClearance) {
            Menu {
                Section("Computers") {
                    ForEach(hostManager.hosts) { host in
                        Button {
                            UIImpactFeedbackGenerator(style: .light).impactOccurred()
                            hostManager.selectHost(host)
                        } label: {
                            Label(host.name, systemImage: host.id == activeHost?.id ? "checkmark" : hostSymbol(for: host))
                            Text(hostManager.store(for: host)?.isConnected == true ? host.displayAddress : "Offline")
                        }
                    }
                }

                Section {
                    Button {
                        pairStart = .scan
                    } label: {
                        Label("Pair with QR Code", systemImage: "qrcode.viewfinder")
                    }

                    Button {
                        pairStart = .manual
                    } label: {
                        Label("Add Computer by Address", systemImage: "plus.circle")
                    }
                }
            } label: {
                HStack(spacing: 8) {
                    NyteAppTile(size: 24)
                    Text(activeHost?.name ?? "Nyte")
                        .font(NyteType.headline)
                        .foregroundStyle(NyteColors.foreground(colorScheme))
                        .lineLimit(1)
                    Image(systemName: "chevron.down")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(NyteColors.muted(colorScheme))
                }
                .padding(.leading, 10)
                .padding(.trailing, 14)
                .frame(minHeight: 44)
                .nyteGlass(in: Capsule())
            }
            .accessibilityLabel("Computers")
            .accessibilityValue(activeHost?.name ?? "")

            Spacer(minLength: 8)

            if activeStore?.isReconnecting == true {
                HStack(spacing: 8) {
                    ProgressView()
                        .controlSize(.small)
                    Text("Reconnecting…")
                        .font(NyteType.description)
                        .foregroundStyle(NyteColors.muted(colorScheme))
                }
                .accessibilityElement(children: .combine)
            }
        }
        .padding(.top, 4)
    }

    @ViewBuilder
    private func hostSection(host: HostConnection, store: SessionListStore) -> some View {
        let sessions = store.sessions
            .filter { !$0.archived && filterMode.includes($0) }
            .sorted { lhs, rhs in
                if lhs.pinned != rhs.pinned { return lhs.pinned }
                return lhs.lastActivityAt > rhs.lastActivityAt
            }

        VStack(alignment: .leading, spacing: 6) {
            if hostManager.hosts.count > 1 {
                Text(host.name)
                    .font(NyteType.section)
                    .foregroundStyle(NyteColors.muted(colorScheme))
                    .padding(.leading, 15)
                    .frame(minHeight: 28)
                    .accessibilityAddTraits(.isHeader)
            }

            if sessions.isEmpty {
                if store.isConnected, !store.loading {
                    emptyCard(host: host)
                }
            } else {
                InboxCard {
                    ForEach(Array(sessions.enumerated()), id: \.element.id) { index, session in
                        NavigationLink(value: SessionRoute(hostID: host.id, hostName: host.name, session: session)) {
                            InboxRow(session: session)
                        }
                        .buttonStyle(.plain)
                        .contextMenu {
                            Button {
                                Task { await store.togglePin(session) }
                            } label: {
                                Label(session.pinned ? "Unpin" : "Pin", systemImage: session.pinned ? "pin.slash" : "pin")
                            }
                            Button {
                                Task { await store.archive(session) }
                            } label: {
                                Label("Archive", systemImage: "archivebox")
                            }
                        }
                        if index < sessions.count - 1 {
                            InboxHairline()
                        }
                    }
                }
            }
        }
    }

    private func emptyCard(host: HostConnection) -> some View {
        InboxCard {
            VStack(alignment: .leading, spacing: 2) {
                Text(filterMode == .all ? "No chats yet" : "No chats match this filter")
                    .font(NyteType.rowTitle)
                    .foregroundStyle(NyteColors.foreground(colorScheme))
                Text(filterMode == .all ? "Chats you start in Nyte on \(host.name) show up here." : "Choose All Chats to see every chat.")
                    .font(NyteType.description)
                    .foregroundStyle(NyteColors.muted(colorScheme))
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 14)
            .padding(.vertical, 14)
        }
    }

    private var bottomDock: some View {
        HStack(spacing: NyteGrid.controlClearance) {
            Button {
                UIImpactFeedbackGenerator(style: .light).impactOccurred()
                showSettings = true
            } label: {
                Image(systemName: "gearshape")
                    .font(.title3.weight(.medium))
                    .foregroundStyle(NyteColors.foreground(colorScheme))
                    .frame(width: 48, height: 48)
                    .nyteGlass(in: Circle())
            }
            .accessibilityLabel("Settings")

            Spacer()

            filterMenu

            Button {
                UIImpactFeedbackGenerator(style: .light).impactOccurred()
                showSwitcher = true
            } label: {
                Image(systemName: "square.grid.2x2.fill")
                    .font(.body.weight(.medium))
                    .foregroundStyle(.white)
                    .frame(width: 48, height: 48)
                    .background(NyteColors.primaryButton(colorScheme), in: Circle())
                    .shadow(color: .black.opacity(0.12), radius: 8, y: 4)
            }
            .accessibilityLabel("Chat switcher")
        }
        .padding(.horizontal, NyteGrid.outerMargin)
        .padding(.top, 8)
        .padding(.bottom, 10)
    }

    private var filterMenu: some View {
        let sessions = hostManager.hosts
            .compactMap { hostManager.store(for: $0)?.sessions }
            .flatMap { $0 }
            .filter { !$0.archived }

        return Menu {
            Section("Show") {
                ForEach(SessionFilterMode.allCases, id: \.self) { mode in
                    Button {
                        filterMode = mode
                    } label: {
                        if filterMode == mode {
                            Label(mode.rawValue, systemImage: "checkmark")
                        } else {
                            Text(mode.rawValue)
                        }
                        Text("\(sessions.filter(mode.includes).count)")
                    }
                }
            }

            if hostManager.hosts.count > 1 {
                Section("Computers") {
                    Button {
                        hostFilter = .all
                    } label: {
                        if hostFilter == .all { Label("All Computers", systemImage: "checkmark") } else { Text("All Computers") }
                    }
                    Button {
                        hostFilter = .online
                    } label: {
                        if hostFilter == .online { Label("Online Only", systemImage: "checkmark") } else { Text("Online Only") }
                    }
                }
            }
        } label: {
            let filtered = filterMode != .all || hostFilter != .all
            Image(systemName: "line.3.horizontal.decrease")
                .font(.body.weight(.medium))
                .foregroundStyle(filtered ? .white : NyteColors.foreground(colorScheme))
                .frame(width: 48, height: 48)
                .background {
                    if filtered {
                        Circle().fill(NyteColors.primaryButton(colorScheme))
                    }
                }
                .nyteGlass(in: Circle())
        }
        .accessibilityLabel("Filter chats")
        .accessibilityValue(filterMode.rawValue)
    }

    private func hostSymbol(for host: HostConnection) -> String {
        let lower = host.name.lowercased()
        if lower.contains("studio") || lower.contains("mini") { return "macstudio" }
        if lower.contains("air") || lower.contains("book") { return "laptopcomputer" }
        if lower.contains("stage") || lower.contains("prod") || lower.contains("server") { return "server.rack" }
        return "desktopcomputer"
    }
}

private struct TailscaleWarning: View {
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        VStack(spacing: 6) {
            Image(systemName: "exclamationmark.triangle.fill")
                .font(.system(size: 28))
                .symbolRenderingMode(.palette)
                .foregroundStyle(NyteColors.foreground(.light), NyteColors.warningStrong(colorScheme))
                .padding(.bottom, 4)
            Text("You may not be connected to Tailscale.")
                .font(NyteType.headline)
            Text("Computers on your tailnet need it to connect.")
                .font(NyteType.description)
        }
        .foregroundStyle(NyteColors.warning(colorScheme))
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 24)
        .padding(.top, 4)
        .padding(.bottom, 18)
        .background {
            Color(hex: 0xFF9000)
                .opacity(colorScheme == .dark ? 0.16 : 0.10)
                .background(NyteColors.background(colorScheme))
                .ignoresSafeArea(edges: .top)
        }
        .overlay(alignment: .bottom) {
            Rectangle()
                .fill(Color(hex: 0xFFA61C).opacity(0.33))
                .frame(height: 1)
        }
        .accessibilityElement(children: .combine)
    }
}

private struct PullHint: View {
    @Environment(\.colorScheme) private var colorScheme
    let progress: CGFloat

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .font(.subheadline.weight(.medium))
            Text("Search chats and commands")
                .font(NyteType.body)
            Spacer()
        }
        .foregroundStyle(NyteColors.muted(colorScheme))
        .padding(.horizontal, 14)
        .frame(height: 44)
        .background(NyteColors.surface(colorScheme), in: Capsule())
        .overlay(Capsule().stroke(NyteColors.border(colorScheme), lineWidth: 1))
        .scaleEffect(0.92 + 0.08 * progress)
        .opacity(progress)
        .accessibilityHidden(true)
    }
}

struct InboxCard<Content: View>: View {
    @Environment(\.colorScheme) private var colorScheme
    @ViewBuilder let content: Content

    var body: some View {
        VStack(spacing: 0) {
            content
        }
        .background(NyteColors.surface(colorScheme))
        .clipShape(RoundedRectangle(cornerRadius: NyteRadii.card, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: NyteRadii.card, style: .continuous)
                .stroke(NyteColors.border(colorScheme), lineWidth: 1)
        )
    }
}

struct InboxHairline: View {
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        Rectangle()
            .fill(NyteColors.separator(colorScheme))
            .frame(height: 1)
            .padding(.leading, InboxRow.textLane)
    }
}

struct InboxRow: View {
    @Environment(\.colorScheme) private var colorScheme
    let session: SessionSummary

    static let padding: CGFloat = 14
    static let iconSize: CGFloat = 32
    static let gap: CGFloat = 12
    static let textLane = padding + iconSize + gap

    private var detail: String {
        if session.needsInput { return "Needs your answer · \(session.workspaceName)" }
        if session.hasFailed { return "\(session.status) · Reply to try again" }
        if session.running { return "Working… · \(session.workspaceName)" }
        return [session.workspaceName, session.branch].compactMap { $0 }.joined(separator: " · ")
    }

    private var detailColor: Color {
        if session.hasFailed { return NyteColors.danger(colorScheme) }
        if session.needsInput { return NyteColors.agentAccent(colorScheme) }
        return NyteColors.muted(colorScheme)
    }

    var body: some View {
        HStack(spacing: Self.gap) {
            RepoIcon(name: session.workspaceName, size: Self.iconSize)

            VStack(alignment: .leading, spacing: 2) {
                Text(session.name)
                    .font(NyteType.rowTitle)
                    .foregroundStyle(NyteColors.foreground(colorScheme))
                    .lineLimit(1)

                HStack(spacing: 8) {
                    Text(detail)
                        .font(NyteType.description)
                        .foregroundStyle(detailColor)
                        .lineLimit(1)
                        .frame(maxWidth: .infinity, alignment: .leading)

                    if session.mark == .idle, session.pinned {
                        Image(systemName: "pin.fill")
                            .font(.caption2)
                            .foregroundStyle(NyteColors.muted(colorScheme))
                            .accessibilityLabel("Pinned")
                    } else {
                        SessionStatusGlyph(session: session)
                    }

                    Text(Self.compactRelativeTime(from: session.lastActivityAt))
                        .font(NyteType.meta)
                        .foregroundStyle(NyteColors.muted(colorScheme))
                        .frame(width: 30, alignment: .trailing)
                }
            }
        }
        .padding(.horizontal, Self.padding)
        .padding(.vertical, 12)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    static func compactRelativeTime(from date: Date) -> String {
        let elapsed = max(0, Int(Date().timeIntervalSince(date)))
        if elapsed < 60 { return "now" }
        if elapsed < 3600 { return "\(elapsed / 60)m" }
        if elapsed < 86400 { return "\(elapsed / 3600)h" }
        if elapsed < 604_800 { return "\(elapsed / 86400)d" }
        return "\(elapsed / 604_800)w"
    }
}

private struct CommandMenu: View {
    @Environment(HostManager.self) private var hostManager
    @Environment(\.colorScheme) private var colorScheme

    let onOpenChat: (SessionRoute) -> Void
    let onOpenSwitcher: () -> Void
    let onPair: () -> Void
    let onSettings: () -> Void
    let onDismiss: () -> Void

    @State private var query = ""
    @FocusState private var focused: Bool

    private struct Command: Identifiable {
        let id: String
        let title: String
        let symbol: String
        let detail: String?
        let run: () -> Void
    }

    private var chats: [SessionRoute] {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let all = hostManager.hosts.flatMap { host in
            (hostManager.store(for: host)?.sessions ?? [])
                .filter { !$0.archived }
                .map { SessionRoute(hostID: host.id, hostName: host.name, session: $0) }
        }
        let matched = trimmed.isEmpty ? all : all.filter {
            $0.session.name.localizedCaseInsensitiveContains(trimmed)
                || $0.session.workspaceName.localizedCaseInsensitiveContains(trimmed)
        }
        return Array(matched.sorted { lhs, rhs in
            if lhs.session.needsAttention != rhs.session.needsAttention { return lhs.session.needsAttention }
            return lhs.session.lastActivityAt > rhs.session.lastActivityAt
        }.prefix(trimmed.isEmpty ? 3 : 6))
    }

    private var commands: [Command] {
        let others = hostManager.hosts.filter { $0.id != hostManager.activeHost?.id }.map { host in
            Command(id: "host-\(host.id)", title: "Switch to \(host.name)", symbol: "desktopcomputer", detail: "Computer") {
                hostManager.selectHost(host)
                onDismiss()
            }
        }
        let all = [Command(id: "switcher", title: "Open Chat Switcher", symbol: "square.grid.2x2", detail: nil, run: onOpenSwitcher)]
            + others
            + [
                Command(id: "pair", title: "Pair a Computer", symbol: "qrcode.viewfinder", detail: nil, run: onPair),
                Command(id: "settings", title: "Settings", symbol: "gearshape", detail: nil, run: onSettings),
            ]
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? all : all.filter { $0.title.localizedCaseInsensitiveContains(trimmed) }
    }

    var body: some View {
        ZStack(alignment: .top) {
            Color.black.opacity(colorScheme == .dark ? 0.4 : 0.12)
                .background(.ultraThinMaterial)
                .ignoresSafeArea()
                .onTapGesture(perform: onDismiss)

            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 10) {
                    HStack(spacing: 8) {
                        Image(systemName: "magnifyingglass")
                            .foregroundStyle(NyteColors.muted(colorScheme))
                        TextField("Search chats and commands", text: $query)
                            .font(NyteType.body)
                            .focused($focused)
                            .autocorrectionDisabled()
                            .textInputAutocapitalization(.never)
                            .submitLabel(.search)
                            .onSubmit(openTopResult)
                    }
                    .padding(.horizontal, 14)
                    .frame(height: 44)
                    .background(NyteColors.fill(colorScheme), in: Capsule())

                    Button("Cancel", action: onDismiss)
                        .font(NyteType.body)
                        .foregroundStyle(NyteColors.foreground(colorScheme))
                }
                .padding(.horizontal, 6)
                .padding(.bottom, 6)

                if !chats.isEmpty {
                    sectionLabel("Chats")
                    ForEach(chats, id: \.session.id) { route in
                        menuRow {
                            onOpenChat(route)
                        } leading: {
                            RepoIcon(name: route.session.workspaceName, size: 24)
                        } title: {
                            route.session.name
                        } trailing: {
                            SessionStatusGlyph(session: route.session)
                        }
                    }
                }

                if !commands.isEmpty {
                    sectionLabel("Commands")
                    ForEach(commands) { command in
                        menuRow(action: command.run) {
                            Image(systemName: command.symbol)
                                .font(.body)
                                .foregroundStyle(NyteColors.foreground(colorScheme))
                        } title: {
                            command.title
                        } trailing: {
                            if let detail = command.detail {
                                Text(detail)
                                    .font(NyteType.footnote)
                                    .foregroundStyle(NyteColors.muted(colorScheme))
                            }
                        }
                    }
                }
            }
            .padding(.top, 10)
            .padding(.bottom, 8)
            .padding(.horizontal, 6)
            .background(NyteColors.surface(colorScheme).opacity(0.96), in: RoundedRectangle(cornerRadius: 30, style: .continuous))
            .shadow(color: .black.opacity(0.16), radius: 24, y: 12)
            .padding(.horizontal, 8)
            .padding(.top, 4)
        }
        .onAppear { focused = true }
    }

    private func sectionLabel(_ title: String) -> some View {
        Text(title)
            .font(NyteType.section)
            .foregroundStyle(NyteColors.muted(colorScheme))
            .padding(.leading, 48)
            .padding(.top, 10)
            .padding(.bottom, 4)
            .accessibilityAddTraits(.isHeader)
    }

    private func menuRow<Leading: View, Trailing: View>(
        action: @escaping () -> Void,
        @ViewBuilder leading: () -> Leading,
        title: () -> String,
        @ViewBuilder trailing: () -> Trailing
    ) -> some View {
        Button {
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            action()
        } label: {
            HStack(spacing: 12) {
                leading()
                    .frame(width: 24)
                Text(title())
                    .font(NyteType.body)
                    .foregroundStyle(NyteColors.foreground(colorScheme))
                    .lineLimit(1)
                    .frame(maxWidth: .infinity, alignment: .leading)
                trailing()
            }
            .padding(.horizontal, 12)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func openTopResult() {
        if let route = chats.first {
            onOpenChat(route)
        } else {
            commands.first?.run()
        }
    }
}
