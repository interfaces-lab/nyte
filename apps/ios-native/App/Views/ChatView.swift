import NyteKit
import SwiftUI
import UIKit

private enum TranscriptSegment: Identifiable {
    case item(ChatItem)
    case tools(id: String, items: [ChatItem])

    var id: String {
        switch self {
        case let .item(item): item.id
        case let .tools(id, _): id
        }
    }
}

struct ChatView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.scenePhase) private var scenePhase

    let hostName: String
    let session: SessionSummary
    @State var store: ChatStore
    let onOpenSwitcher: () -> Void

    @State private var activityItems: [ChatItem]?
    @State private var questionDraft = QuestionDraft()
    @State private var atBottom = true
    @State private var scrollPosition = ScrollPosition(edge: .bottom)

    private var statusLine: (text: String, needsPerson: Bool) {
        switch store.pendingAsk {
        case .approval: return ("Needs your approval", true)
        case .secret: return ("Needs a key", true)
        case .question, .other: return ("Needs your answer", true)
        case nil: break
        }
        if store.waitingForAnswer { return ("Needs your answer", true) }
        if store.isRunning { return ("Working…", false) }
        return (subtitleLine, false)
    }

    private var segments: [TranscriptSegment] {
        store.items.reduce(into: []) { segments, item in
            guard case .tool = item.kind else {
                segments.append(.item(item))
                return
            }
            if case let .tools(id, items) = segments.last {
                segments[segments.count - 1] = .tools(id: id, items: items + [item])
            } else {
                segments.append(.tools(id: "tools-\(item.id)", items: [item]))
            }
        }
    }

    private var subtitleLine: String {
        [hostName, session.workspacePath ?? session.workspaceName, session.branch]
            .compactMap { $0 }
            .joined(separator: " · ")
    }

    var body: some View {
        VStack(spacing: 0) {
            chatHeader
                .padding(.horizontal, NyteGrid.outerMargin)
                .padding(.top, 4)
                .padding(.bottom, 10)

            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if !store.loaded {
                        ProgressView()
                            .frame(maxWidth: .infinity)
                            .padding(.top, 96)
                    } else if store.items.isEmpty && !store.isRunning {
                        VStack(spacing: 12) {
                            NyteAppTile(size: 52, stylized: true)
                            Text("Send a message to get started.")
                                .font(NyteType.description)
                                .foregroundStyle(NyteColors.muted(colorScheme))
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.top, 96)
                    } else {
                        ForEach(segments) { segment in
                            switch segment {
                            case let .item(item):
                                MessageRowView(item: item)
                            case let .tools(_, items):
                                toolGroupRow(items)
                            }
                        }

                        if store.addedLines > 0 || store.removedLines > 0 {
                            reviewStrip
                        }
                    }

                    if let error = store.errorMessage {
                        Text(error)
                            .font(.footnote)
                            .foregroundStyle(NyteColors.danger(colorScheme))
                            .padding(.horizontal, 12)
                            .padding(.vertical, 8)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(NyteColors.danger(colorScheme).opacity(0.08))
                            .clipShape(RoundedRectangle(cornerRadius: NyteRadii.sm, style: .continuous))
                    }
                }
                .padding(.horizontal, NyteGrid.outerMargin)
                .padding(.top, 4)
                .padding(.bottom, 16)
            }
            .scrollPosition($scrollPosition)
            .defaultScrollAnchor(.bottom, for: .initialOffset)
            .defaultScrollAnchor(atBottom ? .bottom : .top, for: .sizeChanges)
            .onScrollGeometryChange(for: Bool.self) { geometry in
                let visibleBottom = geometry.contentOffset.y + geometry.containerSize.height - geometry.contentInsets.bottom
                return geometry.contentSize.height - visibleBottom < 32
            } action: { _, isAtBottom in
                atBottom = isAtBottom
            }
            .overlay(alignment: .bottom) {
                if !atBottom {
                    Button {
                        UIImpactFeedbackGenerator(style: .light).impactOccurred()
                        withAnimation(.spring(duration: 0.35, bounce: 0)) {
                            scrollPosition.scrollTo(edge: .bottom)
                        }
                    } label: {
                        Image(systemName: "arrow.down")
                            .font(.body.weight(.semibold))
                            .foregroundStyle(NyteColors.foreground(colorScheme))
                            .frame(width: 40, height: 40)
                            .nyteGlass(in: Circle())
                    }
                    .accessibilityLabel("Jump to latest")
                    .padding(.bottom, 8)
                    .transition(.opacity)
                }
            }
            .animation(.easeOut(duration: 0.15), value: atBottom)
            .scrollDismissesKeyboard(.interactively)
            .safeAreaInset(edge: .bottom) {
                VStack(spacing: 10) {
                if let ask = store.pendingAsk {
                    AnswerTray(
                        ask: ask,
                        hostName: hostName,
                        draft: $questionDraft,
                        busy: store.isAnswering,
                        error: store.answerError,
                        onAnswer: { answers in Task { await store.answer(answers) } },
                        onSkip: { Task { await store.skipAsk() } },
                        onDecide: { decision in Task { await store.decide(decision) } },
                        onSaveSecret: { value, days in Task { await store.saveSecret(value, days: days) } }
                    )
                    .transition(.move(edge: .bottom).combined(with: .opacity))
                }
                ComposerView(
                    placeholder: { if case .question = store.pendingAsk { return "Or write your own answer" } else { return "Message Nyte…" } }(),
                    isRunning: store.isRunning,
                    isSending: store.isSending,
                    onSend: { text, attachments in
                        if await answerWithOwnText(text, attachments: attachments) { return }
                        await store.send(text, attachments: attachments)
                    },
                    onStop: {
                        await store.stop()
                    },
                    onUpload: store.workspaceID == nil ? nil : { data, name, mime in
                        try await store.upload(data: data, name: name, mime: mime)
                    }
                )
                }
                .animation(.spring(duration: 0.3, bounce: 0), value: store.pendingAsk?.part)
            }
            .onChange(of: store.pendingAsk?.part) { _, part in
                if let part { questionDraft.reset(for: part) }
            }
        }
        .background(NyteColors.canvas(colorScheme).ignoresSafeArea())
        .replacesNavigationBar()
        .sheet(item: Binding(
            get: { activityItems.map(ToolActivity.init) },
            set: { activityItems = $0?.items }
        )) { activity in
            ToolActivitySheetView(items: activity.items)
        }
        .task {
            await store.open()
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active {
                Task { await store.open() }
            }
        }
        .onDisappear {
            store.close()
        }
    }

    private var chatHeader: some View {
        HStack(spacing: 10) {
            Button {
                UIImpactFeedbackGenerator(style: .light).impactOccurred()
                dismiss()
            } label: {
                Image(systemName: "chevron.left")
                    .font(.body.weight(.semibold))
                    .foregroundStyle(NyteColors.foreground(colorScheme))
                    .frame(width: 44, height: 44)
                    .nyteGlass(in: Circle())
            }
            .accessibilityLabel("Back")

            Button {
                UIImpactFeedbackGenerator(style: .light).impactOccurred()
                onOpenSwitcher()
            } label: {
                HStack(spacing: 10) {
                    NyteAppTile(size: 32)

                    VStack(alignment: .leading, spacing: 1) {
                        Text(session.name)
                            .font(NyteType.rowTitle)
                            .foregroundStyle(NyteColors.foreground(colorScheme))
                            .lineLimit(2)

                        Text(statusLine.text)
                            .font(NyteType.footnote)
                            .foregroundStyle(
                                statusLine.needsPerson ? NyteColors.agentAccent(colorScheme) : NyteColors.muted(colorScheme)
                            )
                            .lineLimit(1)
                            .truncationMode(.middle)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(session.name)
            .accessibilityHint("Shows every chat")

            Menu {
                Button {
                    onOpenSwitcher()
                } label: {
                    Label("All Chats", systemImage: "square.grid.2x2")
                }

                Button {
                    Task { await store.reload() }
                } label: {
                    Label("Reload", systemImage: "arrow.clockwise")
                }

                if store.isRunning {
                    Button(role: .destructive) {
                        Task { await store.stop() }
                    } label: {
                        Label("Stop", systemImage: "stop.circle")
                    }
                }
            } label: {
                Image(systemName: "ellipsis")
                    .font(.body.weight(.semibold))
                    .foregroundStyle(NyteColors.foreground(colorScheme))
                    .frame(width: 44, height: 44)
                    .nyteGlass(in: Circle())
            }
            .accessibilityLabel("Chat options")
        }
    }

    private func toolGroupRow(_ items: [ChatItem]) -> some View {
        let working = items.contains {
            if case let .tool(_, _, settled, _, _) = $0.kind { return !settled }
            return false
        }
        let failed = items.filter {
            if case let .tool(_, _, _, failed, _) = $0.kind { return failed }
            return false
        }.count
        let lastSummary: String = {
            if case let .tool(name, summary, _, _, _) = items.last?.kind {
                return summary == name ? name : summary
            }
            return ""
        }()
        let count = items.count == 1 ? "Ran 1 step" : "Ran \(items.count) steps"

        return Button {
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            activityItems = items
        } label: {
            HStack(spacing: 8) {
                if working {
                    ProgressView()
                        .controlSize(.mini)
                } else {
                    Image(systemName: failed > 0 ? "exclamationmark.triangle" : "terminal")
                        .font(.footnote.weight(.medium))
                        .foregroundStyle(failed > 0 ? NyteColors.danger(colorScheme) : NyteColors.muted(colorScheme))
                }

                Text(working ? lastSummary : "\(count)\(failed > 0 ? " · \(failed) failed" : "")")
                    .font(NyteType.footnote)
                    .foregroundStyle(NyteColors.muted(colorScheme))
                    .lineLimit(1)
                    .truncationMode(.tail)

                Spacer(minLength: 4)

                Image(systemName: "chevron.right")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(NyteColors.tertiary(colorScheme))
            }
            .frame(minHeight: 32)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityHint("Shows each step")
    }

    private func answerWithOwnText(_ text: String, attachments: [ChatAttachment]) async -> Bool {
        let own = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard attachments.isEmpty, !own.isEmpty, case let .question(_, questions) = store.pendingAsk else { return false }
        let index = min(questionDraft.current, questions.count - 1)
        if !questionDraft.isPicked(own) {
            questionDraft.toggle(own, multiple: questions[index].multiple)
        }
        if index == questions.count - 1 {
            await store.answer(questionDraft.answers(count: questions.count))
        } else {
            questionDraft.current = index + 1
        }
        return true
    }

    private var reviewStrip: some View {
        HStack(spacing: 8) {
            HStack(spacing: 6) {
                Text("Changes")
                    .font(NyteType.footnote)
                    .foregroundStyle(NyteColors.foreground(colorScheme))
                Text("+\(store.addedLines)")
                    .font(NyteType.meta)
                    .foregroundStyle(NyteColors.success(colorScheme))
                Text("−\(store.removedLines)")
                    .font(NyteType.meta)
                    .foregroundStyle(NyteColors.danger(colorScheme))
            }
            .padding(.horizontal, 13)
            .frame(height: 34)
            .nyteGlass(in: Capsule(), interactive: false)
            .accessibilityElement(children: .combine)

            Button {
                UIImpactFeedbackGenerator(style: .light).impactOccurred()
                Task { await store.send("Review these changes and get them ready to merge.") }
            } label: {
                Text("Ask to Merge")
                    .font(NyteType.footnote.weight(.semibold))
                    .foregroundStyle(NyteColors.foreground(colorScheme))
                    .padding(.horizontal, 13)
                    .frame(height: 34)
                    .nyteGlass(in: Capsule())
            }
            .buttonStyle(.plain)
            .disabled(store.isRunning)
        }
        .padding(.top, 2)
    }
}

private struct ToolActivity: Identifiable {
    let items: [ChatItem]
    var id: String { items.first?.id ?? "" }
}

private struct ToolActivitySheetView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme
    let items: [ChatItem]

    var body: some View {
        NavigationStack {
            ScrollView {
                LazyVStack(spacing: 12) {
                    ForEach(items) { item in
                        if case let .tool(name, summary, settled, failed, output) = item.kind {
                            VStack(alignment: .leading, spacing: 8) {
                                HStack(spacing: 8) {
                                    Group {
                                        if !settled {
                                            ProgressView().controlSize(.mini)
                                        } else {
                                            Image(systemName: failed ? "xmark" : "checkmark")
                                                .foregroundStyle(failed ? NyteColors.danger(colorScheme) : NyteColors.success(colorScheme))
                                        }
                                    }
                                    .font(.caption.weight(.semibold))
                                    Text(name)
                                        .font(.footnote.weight(.semibold).monospaced())
                                        .foregroundStyle(NyteColors.foreground(colorScheme))
                                    if summary != name {
                                        Text(summary)
                                            .font(.footnote)
                                            .foregroundStyle(NyteColors.muted(colorScheme))
                                            .lineLimit(2)
                                    }
                                }

                                if let output, !output.isEmpty {
                                    ScrollView(.horizontal, showsIndicators: false) {
                                        Text(output.count > 4000 ? String(output.prefix(4000)) + "\n…" : output)
                                            .font(.caption.monospaced())
                                            .foregroundStyle(NyteColors.foreground(colorScheme))
                                            .textSelection(.enabled)
                                    }
                                    .padding(10)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .background(NyteColors.canvas(colorScheme))
                                    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                                }
                            }
                            .padding(14)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(NyteColors.surface(colorScheme))
                            .clipShape(RoundedRectangle(cornerRadius: NyteRadii.card, style: .continuous))
                            .overlay(
                                RoundedRectangle(cornerRadius: NyteRadii.card, style: .continuous)
                                    .stroke(NyteColors.border(colorScheme), lineWidth: 1)
                            )
                        }
                    }
                }
                .padding(NyteGrid.outerMargin)
            }
            .background(NyteColors.background(colorScheme).ignoresSafeArea())
            .navigationTitle(items.count == 1 ? "1 Step" : "\(items.count) Steps")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
    }
}
