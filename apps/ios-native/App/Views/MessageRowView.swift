import EnrichedMarkdown
import EnrichedMarkdownSyntaxHighlighting
import NyteKit
import SwiftUI

struct MessageRowView: View {
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    let item: ChatItem

    @State private var reasoningExpanded = false

    var body: some View {
        switch item.kind {
        case let .user(text):
            HStack {
                Spacer(minLength: 56)
                Text(text)
                    .font(NyteType.body)
                    .lineSpacing(3)
                    .foregroundStyle(NyteColors.foreground(colorScheme))
                    .padding(.horizontal, 14)
                    .padding(.vertical, 10)
                    .background(NyteColors.surface(colorScheme), in: RoundedRectangle(cornerRadius: NyteRadii.message, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: NyteRadii.message, style: .continuous)
                            .stroke(NyteColors.border(colorScheme), lineWidth: 1)
                    )
                    .textSelection(.enabled)
            }

        case let .assistantMarkdown(text, streaming):
            VStack(alignment: .leading, spacing: 6) {
                if !text.isEmpty {
                    EnrichedMarkdownText(text)
                        .markdownSyntaxHighlighting()
                }
                if streaming {
                    ProgressView()
                        .controlSize(.mini)
                        .tint(NyteColors.muted(colorScheme))
                        .accessibilityLabel("Writing")
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)

        case let .reasoning(text):
            VStack(alignment: .leading, spacing: 8) {
                Button {
                    withAnimation(reduceMotion ? nil : .spring(duration: 0.24, bounce: 0.1)) {
                        reasoningExpanded.toggle()
                    }
                } label: {
                    HStack(spacing: 6) {
                        Image(systemName: "chevron.right")
                            .font(.caption2.weight(.semibold))
                            .rotationEffect(.degrees(reasoningExpanded ? 90 : 0))
                        Text("Thought")
                            .font(NyteType.footnote)
                    }
                    .foregroundStyle(NyteColors.muted(colorScheme))
                    .frame(minHeight: 32)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityValue(reasoningExpanded ? "Expanded" : "Collapsed")

                if reasoningExpanded {
                    Text(text)
                        .font(NyteType.description)
                        .lineSpacing(3)
                        .foregroundStyle(NyteColors.muted(colorScheme))
                        .padding(.leading, 12)
                        .overlay(alignment: .leading) {
                            Capsule()
                                .fill(NyteColors.separator(colorScheme))
                                .frame(width: 2)
                        }
                        .textSelection(.enabled)
                        .transition(.opacity)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)

        case .tool:
            EmptyView()
        }
    }
}
