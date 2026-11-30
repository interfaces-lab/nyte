import NyteKit
import SwiftUI
import UIKit

struct QuestionDraft: Equatable {
    var part = ""
    var current = 0
    var picked: [Int: [String]] = [:]

    mutating func reset(for part: String) {
        guard self.part != part else { return }
        self = QuestionDraft(part: part)
    }

    func isPicked(_ label: String) -> Bool {
        picked[current, default: []].contains(label)
    }

    mutating func toggle(_ label: String, multiple: Bool) {
        var list = picked[current, default: []]
        if let index = list.firstIndex(of: label) {
            list.remove(at: index)
        } else if multiple {
            list.append(label)
        } else {
            list = [label]
        }
        picked[current] = list
    }

    func answers(count: Int) -> [[String]] {
        (0..<count).map { picked[$0, default: []] }
    }
}

struct AnswerTray: View {
    @Environment(\.colorScheme) private var colorScheme

    let ask: PendingAsk
    let hostName: String
    @Binding var draft: QuestionDraft
    let busy: Bool
    let error: String?
    let onAnswer: ([[String]]) -> Void
    let onSkip: () -> Void
    let onDecide: (String) -> Void
    let onSaveSecret: (String, Int?) -> Void

    @State private var collapsed = false
    @State private var secret = ""
    @State private var revealed = false
    @State private var days: Int? = 7

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            switch ask {
            case let .question(_, questions):
                question(questions)
            case let .approval(_, title, detail):
                approval(title: title, detail: detail)
            case let .secret(_, label, reason, url):
                secretForm(label: label, reason: reason, url: url)
            case .other:
                header("Question")
                Text("Answer it in Nyte on \(hostName). A message sent here steers the run instead.")
                    .font(NyteType.description)
                    .foregroundStyle(NyteColors.muted(colorScheme))
            }

            if busy {
                Text("Sending your answer…")
                    .font(NyteType.footnote)
                    .foregroundStyle(NyteColors.muted(colorScheme))
            } else if let error {
                Text(error)
                    .font(NyteType.footnote)
                    .foregroundStyle(NyteColors.danger(colorScheme))
                    .accessibilityAddTraits(.updatesFrequently)
            }
        }
        .padding(.horizontal, 16)
        .padding(.top, 16)
        .padding(.bottom, 14)
        .background(NyteColors.surface(colorScheme), in: RoundedRectangle(cornerRadius: NyteRadii.composer, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: NyteRadii.composer, style: .continuous)
                .stroke(NyteColors.border(colorScheme), lineWidth: 1)
        )
        .shadow(color: .black.opacity(colorScheme == .dark ? 0.35 : 0.08), radius: 16, y: 6)
        .disabled(busy)
        .padding(.horizontal, NyteGrid.outerMargin)
    }

    @ViewBuilder
    private func question(_ questions: [AskQuestion]) -> some View {
        let index = min(draft.current, questions.count - 1)
        let field = questions[index]
        let last = index == questions.count - 1

        header(questions.count == 1 ? "Question" : "\(index + 1) of \(questions.count) questions", steps: questions.count, current: index)
            .accessibilityLabel(questions.count == 1 ? "Question" : "Question, \(index + 1) of \(questions.count)")

        Text(field.question)
            .font(NyteType.headline)
            .foregroundStyle(NyteColors.foreground(colorScheme))
            .fixedSize(horizontal: false, vertical: true)

        if !collapsed {
            if field.multiple {
                Text("Choose any.")
                    .font(NyteType.footnote)
                    .foregroundStyle(NyteColors.muted(colorScheme))
                    .padding(.top, -6)
            }

            VStack(spacing: 0) {
                ForEach(Array(field.options.enumerated()), id: \.offset) { offset, option in
                    if offset > 0 {
                        Rectangle()
                            .fill(NyteColors.separator(colorScheme))
                            .frame(height: 1)
                            .padding(.leading, 34)
                    }
                    choice(option, multiple: field.multiple)
                }
                ForEach(draft.picked[index, default: []].filter { label in !field.options.contains { $0.label == label } }, id: \.self) { own in
                    Rectangle().fill(NyteColors.separator(colorScheme)).frame(height: 1).padding(.leading, 34)
                    choice(AskOption(label: own, description: "Your own answer"), multiple: field.multiple)
                }
            }
        }

        HStack(spacing: 8) {
            Button("Skip", action: onSkip)
                .font(NyteType.button.weight(.regular))
                .foregroundStyle(NyteColors.muted(colorScheme))
                .frame(minHeight: 44)
            Spacer()
            if index > 0 {
                trayButton("Back", primary: false) { draft.current = index - 1 }
            }
            trayButton(last ? "Submit" : "Next", primary: true) {
                if last {
                    UINotificationFeedbackGenerator().notificationOccurred(.success)
                    onAnswer(draft.answers(count: questions.count))
                } else {
                    draft.current = index + 1
                }
            }
        }
    }

    private func choice(_ option: AskOption, multiple: Bool) -> some View {
        let picked = draft.isPicked(option.label)
        return Button {
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            draft.toggle(option.label, multiple: multiple)
        } label: {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: multiple
                    ? (picked ? "checkmark.square.fill" : "square")
                    : (picked ? "largecircle.fill.circle" : "circle"))
                    .font(.title3)
                    .foregroundStyle(picked ? NyteColors.primaryButton(colorScheme) : NyteColors.tertiary(colorScheme))
                    .frame(width: 22)
                VStack(alignment: .leading, spacing: 1) {
                    Text(option.label)
                        .font(NyteType.rowTitle.weight(picked ? .semibold : .regular))
                        .foregroundStyle(NyteColors.foreground(colorScheme))
                    if !option.description.isEmpty {
                        Text(option.description)
                            .font(NyteType.footnote)
                            .foregroundStyle(NyteColors.muted(colorScheme))
                    }
                }
                Spacer(minLength: 0)
            }
            .padding(.vertical, 10)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(picked ? .isSelected : [])
    }

    @ViewBuilder
    private func approval(title: String, detail: String) -> some View {
        header("Approval")
        Text(title)
            .font(NyteType.headline)
            .foregroundStyle(NyteColors.foreground(colorScheme))
        if !detail.isEmpty {
            Text(detail)
                .font(.footnote.monospaced())
                .foregroundStyle(NyteColors.foreground(colorScheme))
                .textSelection(.enabled)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 12)
                .padding(.vertical, 10)
                .background(NyteColors.canvas(colorScheme), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(NyteColors.border(colorScheme), lineWidth: 1))
        }
        VStack(spacing: 8) {
            trayButton("Allow once", primary: true, wide: true) { onDecide("once") }
            HStack(spacing: 8) {
                trayButton("Allow for this chat", primary: false, wide: true) { onDecide("session") }
                trayButton("Deny", primary: false) { onDecide("deny") }
            }
        }
    }

    @ViewBuilder
    private func secretForm(label: String, reason: String, url: URL?) -> some View {
        header("Secret")
        Text("Add your \(label)")
            .font(NyteType.headline)
            .foregroundStyle(NyteColors.foreground(colorScheme))
        VStack(alignment: .leading, spacing: 4) {
            if !reason.isEmpty {
                Text(reason)
                    .font(NyteType.description)
                    .foregroundStyle(NyteColors.muted(colorScheme))
            }
            if let url, let host = url.host() {
                Link("Open \(host) ↗", destination: url)
                    .font(NyteType.description)
                    .foregroundStyle(NyteColors.accent(colorScheme))
            }
        }
        .padding(.top, -6)

        HStack(spacing: 8) {
            Group {
                if revealed {
                    TextField("Paste it here", text: $secret)
                } else {
                    SecureField("Paste it here", text: $secret)
                }
            }
            .font(NyteType.body)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .textContentType(.password)
            Button {
                revealed.toggle()
            } label: {
                Image(systemName: revealed ? "eye.slash" : "eye")
                    .foregroundStyle(NyteColors.muted(colorScheme))
                    .frame(width: 36, height: 36)
            }
            .accessibilityLabel(revealed ? "Hide \(label)" : "Show \(label)")
        }
        .padding(.leading, 14)
        .padding(.trailing, 6)
        .frame(height: 48)
        .background(NyteColors.canvas(colorScheme), in: RoundedRectangle(cornerRadius: NyteRadii.control, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: NyteRadii.control, style: .continuous).stroke(NyteColors.border(colorScheme), lineWidth: 1))

        Text("Saved to a private file only the agent’s commands can read.")
            .font(NyteType.footnote)
            .foregroundStyle(NyteColors.muted(colorScheme))
            .padding(.top, -4)

        HStack(spacing: 8) {
            Menu {
                Picker("Delete after", selection: $days) {
                    Text("Delete after 24 hours").tag(Int?.some(1))
                    Text("Delete after 3 days").tag(Int?.some(3))
                    Text("Delete after 7 days").tag(Int?.some(7))
                    Text("Delete after 30 days").tag(Int?.some(30))
                    Text("Never delete").tag(Int?.none)
                }
            } label: {
                HStack(spacing: 6) {
                    Text(days.map { $0 == 1 ? "Delete after 24 hours" : "Delete after \($0) days" } ?? "Never delete")
                    Image(systemName: "chevron.up.chevron.down").font(.caption2.weight(.semibold))
                }
                .font(NyteType.footnote.weight(.medium))
                .foregroundStyle(NyteColors.foreground(colorScheme))
                .padding(.horizontal, 12)
                .frame(height: 36)
                .background(NyteColors.raised(colorScheme), in: Capsule())
            }
            Spacer()
            Button("Skip", action: onSkip)
                .font(NyteType.button.weight(.regular))
                .foregroundStyle(NyteColors.muted(colorScheme))
                .frame(minHeight: 44)
            trayButton("Save", primary: true) {
                let value = secret.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !value.isEmpty else { return }
                onSaveSecret(value, days)
                secret = ""
            }
        }
    }

    private func header(_ title: String, steps: Int = 0, current: Int = 0) -> some View {
        HStack(spacing: 8) {
            Text(title)
                .font(NyteType.section)
                .foregroundStyle(NyteColors.muted(colorScheme))
            if steps > 1 {
                HStack(spacing: 5) {
                    ForEach(0..<steps, id: \.self) { step in
                        Capsule()
                            .fill(step < current ? NyteColors.success(colorScheme)
                                : step == current ? NyteColors.foreground(colorScheme)
                                : NyteColors.tertiary(colorScheme).opacity(0.5))
                            .frame(width: step == current ? 14 : 6, height: 6)
                    }
                }
                .accessibilityHidden(true)
            }
            Spacer()
            if case .question = ask {
                Button {
                    withAnimation(.easeOut(duration: 0.2)) { collapsed.toggle() }
                } label: {
                    Image(systemName: collapsed ? "chevron.up" : "chevron.down")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(NyteColors.tertiary(colorScheme))
                        .frame(width: 32, height: 28)
                }
                .accessibilityLabel(collapsed ? "Show choices" : "Hide choices")
            }
        }
        .frame(minHeight: 20)
    }

    private func trayButton(_ title: String, primary: Bool, wide: Bool = false, action: @escaping () -> Void) -> some View {
        Button {
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            action()
        } label: {
            Text(title)
                .font(NyteType.button)
                .lineLimit(1)
                .foregroundStyle(primary ? .white : NyteColors.foreground(colorScheme))
                .padding(.horizontal, 20)
                .frame(maxWidth: wide ? .infinity : nil)
                .frame(height: 44)
                .background(primary ? NyteColors.primaryButton(colorScheme) : NyteColors.raised(colorScheme), in: Capsule())
        }
        .buttonStyle(.plain)
    }
}
