import NyteKit
import SwiftUI
import UIKit

struct MultitaskSwitcherView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(HostManager.self) private var hostManager
    @Environment(\.colorScheme) private var colorScheme

    let activeRoute: SessionRoute?
    let onSelect: (SessionRoute) -> Void

    @State private var selectedHostID: String?
    @State private var focusedID: String?
    @State private var previews: [String: [ChatItem]] = [:]

    private var currentHost: HostConnection? {
        hostManager.hosts.first { $0.id == selectedHostID } ?? hostManager.activeHost
    }

    private var sessions: [SessionSummary] {
        guard let host = currentHost, let store = hostManager.store(for: host) else { return [] }
        return store.sessions
            .filter { !$0.archived }
            .sorted { $0.lastActivityAt < $1.lastActivityAt }
    }

    var body: some View {
        GeometryReader { geometry in
            let cardWidth = (geometry.size.width * 0.62).rounded()
            let cardHeight = min(geometry.size.height - 96, (cardWidth * 2.26).rounded())
            let step = (geometry.size.width * 0.57).rounded()
            let leading = (geometry.size.width * 0.19).rounded()

            Group {
                if sessions.isEmpty {
                    emptyDeck
                } else {
                    deck(width: geometry.size.width, cardWidth: cardWidth, cardHeight: cardHeight, step: step, leading: leading)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .background(deckBackground.ignoresSafeArea())
        .safeAreaInset(edge: .bottom) {
            toolbar
        }
        .onAppear {
            selectedHostID = activeRoute?.hostID ?? hostManager.activeHost?.id
            focusedID = activeRoute?.session.id ?? sessions.last?.id
        }
    }

    private func deck(width: CGFloat, cardWidth: CGFloat, cardHeight: CGFloat, step: CGFloat, leading: CGFloat) -> some View {
        ScrollView(.horizontal) {
            LazyHStack(alignment: .center, spacing: step - cardWidth) {
                ForEach(sessions) { session in
                    deckCard(session: session, cardWidth: cardWidth, cardHeight: cardHeight, step: step, deckWidth: width)
                        .id(session.id)
                }
            }
            .scrollTargetLayout()
        }
        .contentMargins(.leading, leading, for: .scrollContent)
        .contentMargins(.trailing, width - leading - cardWidth, for: .scrollContent)
        .scrollTargetBehavior(.viewAligned)
        .scrollPosition(id: $focusedID, anchor: .leading)
        .scrollIndicators(.hidden)
    }

    private func deckCard(session: SessionSummary, cardWidth: CGFloat, cardHeight: CGFloat, step: CGFloat, deckWidth: CGFloat) -> some View {
        ZStack(alignment: .topLeading) {
            RepoIcon(name: session.workspaceName, size: 20)
                .padding(.leading, 2)
                .visualEffect { content, proxy in
                    content.offset(x: Self.stackOffset(minX: proxy.frame(in: .scrollView).minX - 2))
                }

            HStack(spacing: 8) {
                Text(session.name)
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(NyteColors.foreground(colorScheme))
                    .lineLimit(1)
                Spacer(minLength: 0)
                SessionStatusGlyph(session: session)
            }
            .frame(width: step - 42, height: 20, alignment: .leading)
            .padding(.leading, 30)
            .visualEffect { content, proxy in
                let minX = proxy.frame(in: .scrollView).minX
                return content
                    .offset(x: Self.stackOffset(minX: minX))
                    .opacity(1 + min(0, minX) / 24)
            }

            Button {
                UIImpactFeedbackGenerator(style: .light).impactOccurred()
                if let host = currentHost {
                    onSelect(SessionRoute(hostID: host.id, hostName: host.name, session: session))
                }
            } label: {
                ChatCardPreview(session: session, items: previews[session.id], fullWidth: deckWidth)
                    .frame(width: cardWidth, height: cardHeight)
                    .background(NyteColors.canvas(colorScheme))
                    .clipShape(RoundedRectangle(cornerRadius: 26, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 26, style: .continuous)
                            .stroke(NyteColors.border(colorScheme).opacity(0.6), lineWidth: 0.5)
                    )
                    .shadow(color: Color(hex: 0x2A2050).opacity(colorScheme == .dark ? 0.5 : 0.12), radius: 12, y: 8)
                    .shadow(color: Color(hex: 0x2A2050).opacity(colorScheme == .dark ? 0.3 : 0.08), radius: 30, y: 30)
            }
            .buttonStyle(.plain)
            .visualEffect { content, proxy in
                let minX = proxy.frame(in: .scrollView).minX
                let depth = min(1, max(0, -minX / step))
                return content
                    .offset(x: Self.stackOffset(minX: minX))
                    .scaleEffect(1 - depth * 0.04, anchor: .leading)
                    .brightness(-depth * 0.04)
            }
            .padding(.top, 30)
        }
        .frame(width: cardWidth, alignment: .leading)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(session.name)
        .accessibilityValue(session.running ? "Working" : session.status)
        .accessibilityAddTraits(.isButton)
        .task(id: session.id) {
            await loadPreview(session)
        }
    }

    private nonisolated static func stackOffset(minX: CGFloat) -> CGFloat {
        -min(0, minX) * 0.78
    }

    private var emptyDeck: some View {
        VStack(spacing: 12) {
            NyteAppTile(size: 48, stylized: true)
            Text("No chats yet")
                .font(NyteType.headline)
                .foregroundStyle(NyteColors.foreground(colorScheme))
            Text("Chats you start show up here, so you can jump between them.")
                .font(NyteType.description)
                .foregroundStyle(NyteColors.muted(colorScheme))
                .multilineTextAlignment(.center)
                .padding(.horizontal, 36)
        }
    }

    private var toolbar: some View {
        HStack {
            Spacer()
            Button {
                UIImpactFeedbackGenerator(style: .light).impactOccurred()
                dismiss()
            } label: {
                Image(systemName: "xmark")
                    .font(.body.weight(.semibold))
                    .foregroundStyle(NyteColors.foreground(colorScheme))
                    .frame(width: 48, height: 48)
                    .nyteGlass(in: Circle())
            }
            .accessibilityLabel("Close")
        }
        .padding(.horizontal, NyteGrid.outerMargin)
        .padding(.top, 8)
        .padding(.bottom, 10)
    }

    private var deckBackground: LinearGradient {
        let colors = colorScheme == .dark
            ? [Color(hex: 0x232A44).opacity(0.6), NyteColors.background(.dark)]
            : [Color(hex: 0xE6ECFB), NyteColors.background(.light)]
        return LinearGradient(colors: colors, startPoint: .top, endPoint: .bottom)
    }

    private func loadPreview(_ session: SessionSummary) async {
        guard previews[session.id] == nil,
              let host = currentHost,
              let store = hostManager.makeChatStore(session: session, hostID: host.id)
        else { return }
        await store.reload()
        previews[session.id] = Array(store.items.suffix(10))
    }
}

private struct ChatCardPreview: View {
    @Environment(\.colorScheme) private var colorScheme
    let session: SessionSummary
    let items: [ChatItem]?
    let fullWidth: CGFloat

    var body: some View {
        GeometryReader { geometry in
            let scale = geometry.size.width / fullWidth
            VStack(alignment: .leading, spacing: 12) {
                header
                VStack(alignment: .leading, spacing: 12) {
                    Spacer(minLength: 0)
                    if let items {
                        ForEach(rows(items)) { row in
                            switch row {
                            case let .item(item):
                                MessageRowView(item: item)
                            case let .tools(_, count):
                                Label(count == 1 ? "Ran 1 step" : "Ran \(count) steps", systemImage: "terminal")
                                    .font(NyteType.footnote)
                                    .foregroundStyle(NyteColors.muted(colorScheme))
                            }
                        }
                    } else {
                        ProgressView()
                            .frame(maxWidth: .infinity)
                        Spacer(minLength: 0)
                    }
                }
                .frame(maxHeight: .infinity)
                .clipped()
                composer
            }
            .padding(.horizontal, NyteGrid.outerMargin)
            .padding(.top, 14)
            .padding(.bottom, 12)
            .frame(width: fullWidth, height: geometry.size.height / scale, alignment: .top)
            .scaleEffect(scale, anchor: .topLeading)
            .allowsHitTesting(false)
        }
        .accessibilityHidden(true)
    }

    private var header: some View {
        HStack(spacing: 10) {
            Image(systemName: "chevron.left")
                .font(.body.weight(.semibold))
                .frame(width: 44, height: 44)
                .background(NyteColors.fill(colorScheme), in: Circle())
            VStack(alignment: .leading, spacing: 1) {
                Text(session.name)
                    .font(NyteType.rowTitle)
                    .lineLimit(1)
                Text(session.running ? "Working…" : session.status)
                    .font(NyteType.footnote)
                    .foregroundStyle(SessionStatusGlyph.tint(for: session, scheme: colorScheme))
                    .lineLimit(1)
            }
        }
        .foregroundStyle(NyteColors.foreground(colorScheme))
    }

    private var composer: some View {
        HStack(spacing: 10) {
            Circle().fill(NyteColors.fill(colorScheme)).frame(width: 32, height: 32)
            Text("Message Nyte…")
                .font(NyteType.body)
                .foregroundStyle(NyteColors.tertiary(colorScheme))
            Spacer()
        }
        .padding(.horizontal, 9)
        .padding(.vertical, 7)
        .overlay(
            RoundedRectangle(cornerRadius: NyteRadii.composer, style: .continuous)
                .stroke(NyteColors.border(colorScheme), lineWidth: 1)
        )
    }

    private enum PreviewRow: Identifiable {
        case item(ChatItem)
        case tools(id: String, count: Int)

        var id: String {
            switch self {
            case let .item(item): item.id
            case let .tools(id, _): id
            }
        }
    }

    private func rows(_ items: [ChatItem]) -> [PreviewRow] {
        items.reduce(into: []) { rows, item in
            guard case .tool = item.kind else {
                rows.append(.item(item))
                return
            }
            if case let .tools(id, count) = rows.last {
                rows[rows.count - 1] = .tools(id: id, count: count + 1)
            } else {
                rows.append(.tools(id: "tools-\(item.id)", count: 1))
            }
        }
    }
}

struct RepoIcon: View {
    @Environment(\.colorScheme) private var colorScheme
    let name: String
    let size: CGFloat

    var body: some View {
        Image(systemName: "folder")
            .font(.system(size: size * 0.5, weight: .regular))
            .foregroundStyle(NyteColors.muted(colorScheme))
            .frame(width: size, height: size)
            .background(NyteColors.raised(colorScheme), in: RoundedRectangle(cornerRadius: size * 0.25, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: size * 0.25, style: .continuous)
                    .stroke(NyteColors.border(colorScheme).opacity(0.6), lineWidth: 0.5)
            )
            .accessibilityHidden(true)
    }
}

struct SessionStatusGlyph: View {
    @Environment(\.colorScheme) private var colorScheme
    let session: SessionSummary

    static func tint(for session: SessionSummary, scheme: ColorScheme) -> Color {
        if session.hasFailed { return NyteColors.danger(scheme) }
        if session.needsInput { return NyteColors.agentAccent(scheme) }
        return NyteColors.muted(scheme)
    }

    var body: some View {
        switch session.mark {
        case .waiting:
            Image(systemName: "hand.raised")
                .font(.footnote.weight(.semibold))
                .foregroundStyle(Self.tint(for: session, scheme: colorScheme))
        case .failed:
            Image(systemName: "exclamationmark.triangle")
                .font(.footnote.weight(.semibold))
                .foregroundStyle(Self.tint(for: session, scheme: colorScheme))
        case .working:
            ProgressView()
                .controlSize(.mini)
        case .idle:
            EmptyView()
        }
    }
}
