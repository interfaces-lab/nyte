import NyteKit
import SwiftUI
import UIKit

struct SettingsView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(HostManager.self) private var hostManager
    @Environment(AppSettings.self) private var settings
    @Environment(\.colorScheme) private var colorScheme

    @State private var searchText = ""
    @State private var showHostsManager = false
    @State private var showTailscaleDetails = false
    @State private var showInterface = false

    private func matches(_ title: String) -> Bool {
        let query = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !query.isEmpty else { return true }
        return title.localizedCaseInsensitiveContains(query)
    }

    private var tailscaleSummary: String {
        guard let store = hostManager.activeStore else { return "Offline" }
        switch store.status {
        case let .connected(_, principal):
            return principal?.transport == "tailscale" ? "Connected" : "Local"
        case .connecting:
            return "Connecting"
        case .failed, .disconnected:
            return "Offline"
        }
    }

    private var appVersion: String {
        Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1.0.0"
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                header
                    .padding(.horizontal, NyteGrid.outerMargin)
                    .padding(.top, 14)
                    .padding(.bottom, 14)

                ScrollView {
                    VStack(spacing: 16) {
                        if matches("Computers") || matches("Tailscale") {
                            SettingsCard {
                                if matches("Computers") {
                                    SettingsRow(
                                        icon: .symbol("desktopcomputer", background: Color(hex: 0xAF52DE)),
                                        title: "Computers",
                                        badge: "\(hostManager.hosts.count)"
                                    ) {
                                        showHostsManager = true
                                    }
                                }
                                if matches("Computers") && matches("Tailscale") {
                                    SettingsInsetHairline()
                                }
                                if matches("Tailscale") {
                                    SettingsRow(
                                        icon: .symbol("network", background: Color(hex: 0x161618)),
                                        title: "Tailscale",
                                        value: tailscaleSummary,
                                        valueColor: tailscaleSummary == "Connected"
                                            ? NyteColors.success(colorScheme)
                                            : NyteColors.tertiary(colorScheme)
                                    ) {
                                        showTailscaleDetails = true
                                    }
                                }
                            }
                        }

                        if matches("Interface") || matches("Appearance") || matches("Markdown") {
                            SettingsCard {
                                SettingsRow(
                                    icon: .symbol("circle.lefthalf.filled", background: Color(hex: 0x0A84FF)),
                                    title: "Interface",
                                    value: settings.appearance.rawValue
                                ) {
                                    showInterface = true
                                }
                            }
                        }

                        if matches("About Nyte") {
                            SettingsCard {
                                SettingsRow(
                                    icon: .nyteTile,
                                    title: "About Nyte",
                                    value: appVersion,
                                    action: nil
                                )
                            }
                        }
                    }
                    .padding(.horizontal, NyteGrid.outerMargin)
                    .padding(.bottom, 20)
                }
                .scrollDismissesKeyboard(.interactively)
            }
            .background(NyteColors.background(colorScheme).ignoresSafeArea())
            .safeAreaInset(edge: .bottom) {
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass")
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(NyteColors.tertiary(colorScheme))
                    TextField("Search", text: $searchText)
                        .font(NyteType.body)
                        .foregroundStyle(NyteColors.foreground(colorScheme))
                        .autocorrectionDisabled()
                    if !searchText.isEmpty {
                        Button { searchText = "" } label: {
                            Image(systemName: "xmark.circle.fill")
                                .foregroundStyle(NyteColors.tertiary(colorScheme))
                        }
                    }
                }
                .padding(.horizontal, 16)
                .frame(height: 48)
                .nyteGlass(in: Capsule())
                .padding(.horizontal, NyteGrid.outerMargin)
                .padding(.top, 8)
                .padding(.bottom, 12)
            }
            .replacesNavigationBar()
            .navigationDestination(isPresented: $showHostsManager) {
                RemoteHostsDetailView()
            }
            .navigationDestination(isPresented: $showTailscaleDetails) {
                TailscaleDetailView()
            }
            .navigationDestination(isPresented: $showInterface) {
                InterfaceSettingsView()
            }
        }
    }

    private var header: some View {
        ZStack {
            Text("Settings")
                .font(NyteType.headline)
                .accessibilityAddTraits(.isHeader)
                .foregroundStyle(NyteColors.foreground(colorScheme))

            HStack {
                Spacer()
                Button {
                    UIImpactFeedbackGenerator(style: .light).impactOccurred()
                    dismiss()
                } label: {
                    Image(systemName: "xmark")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(NyteColors.foreground(colorScheme))
                        .frame(width: 44, height: 44)
                        .nyteGlass(in: Circle())
                }
                .accessibilityLabel("Close settings")
            }
        }
    }
}

private enum SettingsBadgeIcon {
    case symbol(String, background: Color)
    case nyteTile
}

private struct SettingsCard<Content: View>: View {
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

private struct SettingsInsetHairline: View {
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        Rectangle()
            .fill(NyteColors.separator(colorScheme))
            .frame(height: 1)
            .padding(.leading, NyteGrid.innerPadding + NyteGrid.settingsIconSlot + NyteGrid.rowGap)
            .padding(.trailing, NyteGrid.innerPadding)
    }
}

private struct SettingsIconBadge: View {
    let icon: SettingsBadgeIcon

    var body: some View {
        switch icon {
        case let .symbol(name, bg):
            ZStack {
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .fill(bg)
                Image(systemName: name)
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(.white)
            }
            .frame(width: NyteGrid.settingsIconSlot, height: NyteGrid.settingsIconSlot)

        case .nyteTile:
            NyteAppTile(size: NyteGrid.settingsIconSlot)
        }
    }
}

private struct SettingsRow: View {
    @Environment(\.colorScheme) private var colorScheme

    let icon: SettingsBadgeIcon
    let title: String
    var value: String? = nil
    var valueColor: Color? = nil
    var badge: String? = nil
    let action: (() -> Void)?

    var body: some View {
        Button {
            action?()
        } label: {
            HStack(spacing: NyteGrid.rowGap) {
                SettingsIconBadge(icon: icon)

                Text(title)
                    .font(NyteType.body)
                    .foregroundStyle(NyteColors.foreground(colorScheme))
                    .frame(maxWidth: .infinity, alignment: .leading)

                if let badge {
                    Text(badge)
                        .font(NyteType.footnote.weight(.semibold).monospacedDigit())
                        .foregroundStyle(NyteColors.muted(colorScheme))
                        .padding(.horizontal, 8)
                        .padding(.vertical, 2)
                        .background(NyteColors.raised(colorScheme), in: Capsule())
                }

                if let value {
                    Text(value)
                        .font(NyteType.body)
                        .foregroundStyle(valueColor ?? NyteColors.tertiary(colorScheme))
                }

                if action != nil {
                    Image(systemName: "chevron.right")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(NyteColors.tertiary(colorScheme).opacity(0.75))
                        .frame(width: NyteGrid.chevronSlot, alignment: .trailing)
                }
            }
            .padding(.horizontal, NyteGrid.innerPadding)
            .padding(.vertical, 12)
            .frame(minHeight: 52)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(action == nil)
    }
}

private struct RemoteHostsDetailView: View {
    @Environment(HostManager.self) private var hostManager
    @State private var showPairSheet = false

    var body: some View {
        List {
            Section("Paired Computers") {
                ForEach(hostManager.hosts) { host in
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(host.name)
                                .font(NyteType.body)
                            Text(host.displayAddress)
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        Spacer()
                        if host.id == hostManager.activeHost?.id {
                            Image(systemName: "checkmark")
                                .foregroundStyle(.tint)
                        }
                    }
                    .contentShape(Rectangle())
                    .onTapGesture {
                        hostManager.selectHost(host)
                    }
                    .swipeActions {
                        Button("Forget", role: .destructive) {
                            Task { await hostManager.disconnect(host: host) }
                        }
                    }
                }
            }

            Section {
                Button {
                    showPairSheet = true
                } label: {
                    Label("Pair a Computer", systemImage: "plus")
                }
            }
        }
        .navigationTitle("Computers")
        .navigationBarTitleDisplayMode(.inline)
        .sheet(isPresented: $showPairSheet) {
            PairHostModalSheet(start: .choose)
        }
    }
}

private struct TailscaleDetailView: View {
    @Environment(HostManager.self) private var hostManager

    var body: some View {
        List {
            if let host = hostManager.activeHost, let store = hostManager.activeStore {
                Section("Active Connection") {
                    LabeledContent("Computer", value: host.name)
                    LabeledContent("Address", value: host.url.absoluteString)
                    if case let .connected(version, principal) = store.status {
                        LabeledContent("Server Version", value: version)
                        if let principal {
                            LabeledContent("Transport", value: principal.transport)
                            if let login = principal.loginName, !login.isEmpty {
                                LabeledContent("Identity", value: login)
                            }
                        }
                    }
                }

                if let ts = store.tailscale {
                    Section("Tailscale") {
                        LabeledContent("State", value: ts.state)
                        LabeledContent("HTTPS", value: ts.https)
                        if let addr = ts.address, !addr.isEmpty {
                            LabeledContent("Tailnet Address", value: addr)
                        }
                    }
                }
            }
        }
        .navigationTitle("Tailscale")
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct InterfaceSettingsView: View {
    @Environment(AppSettings.self) private var settings
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        @Bindable var settings = settings
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                VStack(alignment: .leading, spacing: 10) {
                    Text("Appearance")
                        .font(NyteType.section)
                        .foregroundStyle(NyteColors.muted(colorScheme))
                        .padding(.leading, 4)
                    HStack(spacing: 12) {
                        ForEach(InterfaceAppearance.allCases) { option in
                            AppearanceCard(option: option, selected: settings.appearance == option) {
                                UIImpactFeedbackGenerator(style: .light).impactOccurred()
                                settings.appearance = option
                            }
                        }
                    }
                }

                VStack(alignment: .leading, spacing: 10) {
                    Text("Replies")
                        .font(NyteType.section)
                        .foregroundStyle(NyteColors.muted(colorScheme))
                        .padding(.leading, 4)
                    Picker("Markdown style", selection: $settings.markdownTheme) {
                        ForEach(MarkdownThemeChoice.allCases) { option in
                            Text(option.rawValue).tag(option)
                        }
                    }
                    .pickerStyle(.segmented)
                }
            }
            .padding(NyteGrid.outerMargin)
        }
        .background(NyteColors.background(colorScheme).ignoresSafeArea())
        .navigationTitle("Interface")
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct AppearanceCard: View {
    @Environment(\.colorScheme) private var colorScheme
    let option: InterfaceAppearance
    let selected: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            VStack(spacing: 8) {
                preview
                    .frame(height: 96)
                    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 14, style: .continuous)
                            .stroke(
                                selected ? NyteColors.accent(colorScheme) : NyteColors.border(colorScheme),
                                lineWidth: selected ? 2.5 : 1
                            )
                    )
                Text(option.rawValue)
                    .font(NyteType.description.weight(selected ? .semibold : .regular))
                    .foregroundStyle(NyteColors.foreground(colorScheme))
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    @ViewBuilder
    private var preview: some View {
        switch option {
        case .light: miniature(.light)
        case .dark: miniature(.dark)
        case .auto:
            HStack(spacing: 0) {
                miniature(.light)
                miniature(.dark)
            }
        }
    }

    private func miniature(_ scheme: ColorScheme) -> some View {
        ZStack(alignment: .topLeading) {
            NyteColors.background(scheme)
            VStack(alignment: .leading, spacing: 5) {
                Capsule().fill(NyteColors.foreground(scheme).opacity(0.7)).frame(width: 28, height: 5)
                RoundedRectangle(cornerRadius: 4).fill(NyteColors.surface(scheme)).frame(height: 18)
                RoundedRectangle(cornerRadius: 4).fill(NyteColors.surface(scheme)).frame(height: 18)
                Spacer(minLength: 0)
                HStack {
                    Spacer()
                    Capsule().fill(NyteColors.surface(scheme)).overlay(Capsule().stroke(NyteColors.border(scheme), lineWidth: 1)).frame(width: 30, height: 9)
                }
            }
            .padding(9)
        }
    }
}
