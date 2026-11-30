import EnrichedMarkdown
import EnrichedMarkdownSyntaxHighlighting
import SwiftUI

enum NyteColors {
    static func background(_ scheme: ColorScheme) -> Color {
        scheme == .dark ? Color(hex: 0x191919) : Color(hex: 0xF9F8F7)
    }

    static func canvas(_ scheme: ColorScheme) -> Color {
        scheme == .dark ? Color(hex: 0x1B1B1B) : Color(hex: 0xFFFFFF)
    }

    static func surface(_ scheme: ColorScheme) -> Color {
        scheme == .dark ? Color(hex: 0x202020) : Color(hex: 0xFFFFFF)
    }

    static func raised(_ scheme: ColorScheme) -> Color {
        scheme == .dark ? Color(hex: 0x262626) : Color(hex: 0xF5F3F2)
    }

    static func fill(_ scheme: ColorScheme) -> Color {
        scheme == .dark ? Color.white.opacity(0.06) : Color(hex: 0x3B1400).opacity(0.05)
    }

    static func foreground(_ scheme: ColorScheme) -> Color {
        scheme == .dark ? Color(hex: 0xE6E5E3) : Color(hex: 0x2C2C2B)
    }

    static func muted(_ scheme: ColorScheme) -> Color {
        scheme == .dark ? Color(hex: 0xA19E99) : Color(hex: 0x5F5E59)
    }

    static func tertiary(_ scheme: ColorScheme) -> Color {
        scheme == .dark ? Color(hex: 0x7D7A75) : Color(hex: 0xA19E99)
    }

    static func accent(_ scheme: ColorScheme) -> Color {
        scheme == .dark ? Color(hex: 0x669FDE) : Color(hex: 0x3C5F85)
    }

    static func agentAccent(_ scheme: ColorScheme) -> Color {
        scheme == .dark ? Color(hex: 0xFF7836) : Color(hex: 0x9C4212)
    }

    static func primaryButton(_ scheme: ColorScheme) -> Color {
        Color(hex: 0x6B6864)
    }

    static func danger(_ scheme: ColorScheme) -> Color {
        scheme == .dark ? Color(hex: 0xFF4E54) : Color(hex: 0xA63536)
    }

    static func stop(_ scheme: ColorScheme) -> Color {
        Color(hex: 0xFF3042)
    }

    static func warning(_ scheme: ColorScheme) -> Color {
        scheme == .dark ? Color(hex: 0xFF9E22) : Color(hex: 0x955A14)
    }

    static func warningStrong(_ scheme: ColorScheme) -> Color {
        Color(hex: 0xF79000)
    }

    static func success(_ scheme: ColorScheme) -> Color {
        scheme == .dark ? Color(hex: 0x3EC67A) : Color(hex: 0x116D3E)
    }

    static func border(_ scheme: ColorScheme) -> Color {
        scheme == .dark ? Color(hex: 0x383836) : Color(hex: 0xE6E5E3)
    }

    static func separator(_ scheme: ColorScheme) -> Color {
        scheme == .dark ? Color(hex: 0x262626) : Color(hex: 0xF0EFED)
    }
}

enum NyteType {
    static let display = Font.largeTitle.weight(.bold)
    static let title = Font.title3.weight(.semibold)
    static let headline = Font.headline
    static let body = Font.body
    static let button = Font.body.weight(.semibold)
    static let rowTitle = Font.callout.weight(.semibold)
    static let description = Font.subheadline
    static let section = Font.footnote.weight(.semibold)
    static let footnote = Font.footnote
    static let meta = Font.caption.monospacedDigit()
}

enum NyteGrid {
    static let outerMargin: CGFloat = 16
    static let innerPadding: CGFloat = 16
    static let hostIconSlot: CGFloat = 20
    static let rowIconSlot: CGFloat = 36
    static let settingsIconSlot: CGFloat = 28
    static let chevronSlot: CGFloat = 8
    static let rowGap: CGFloat = 12
    static let sectionGap: CGFloat = 20
    static let controlClearance: CGFloat = 12
}

enum NyteRadii {
    static let sm: CGFloat = 8
    static let control: CGFloat = 14
    static let message: CGFloat = 12
    static let card: CGFloat = 16
    static let composer: CGFloat = 24
    static let sheet: CGFloat = 34
}

struct NyteGlassSurface<S: InsettableShape>: ViewModifier {
    @Environment(\.colorScheme) private var colorScheme
    let shape: S
    let interactive: Bool

    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            content
                .glassEffect(interactive ? .regular.interactive() : .regular, in: shape)
        } else {
            content
                .background(.ultraThinMaterial, in: shape)
                .overlay(shape.stroke(NyteColors.border(colorScheme), lineWidth: 1))
        }
    }
}

struct NyteGlassButtonModifier: ViewModifier {
    let prominent: Bool
    let tintColor: Color?

    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            if prominent {
                content
                    .buttonStyle(.glassProminent)
                    .tint(tintColor ?? NyteColors.primaryButton(.light))
            } else {
                content
                    .buttonStyle(.glass)
            }
        } else {
            if prominent {
                content
                    .buttonStyle(.borderedProminent)
                    .tint(tintColor ?? NyteColors.primaryButton(.light))
            } else {
                content
                    .buttonStyle(.bordered)
            }
        }
    }
}

extension View {
    func nyteGlass<S: InsettableShape>(in shape: S, interactive: Bool = true) -> some View {
        modifier(NyteGlassSurface(shape: shape, interactive: interactive))
    }

    func nyteGlassButton(prominent: Bool = false, tint: Color? = nil) -> some View {
        modifier(NyteGlassButtonModifier(prominent: prominent, tintColor: tint))
    }
}

enum NyteMarkdownTheme {
    static func build(for scheme: ColorScheme) -> MarkdownTheme {
        let fg = NyteColors.foreground(scheme)
        let muted = NyteColors.muted(scheme)
        let accent = NyteColors.accent(scheme)
        let fill = NyteColors.surface(scheme)
        let inlineFill = NyteColors.fill(scheme)
        let sep = NyteColors.separator(scheme)

        let purple = scheme == .dark ? Color(hex: 0xD2A8FF) : Color(hex: 0x8250DF)
        let green = scheme == .dark ? Color(hex: 0x7EE787) : Color(hex: 0x116329)
        let teal = scheme == .dark ? Color(hex: 0x92B9F0) : Color(hex: 0x0550AE)
        let blue = scheme == .dark ? Color(hex: 0x92B9F0) : Color(hex: 0x0969DA)
        let orange = scheme == .dark ? Color(hex: 0xFFA657) : Color(hex: 0x953800)

        return MarkdownTheme {
            Paragraph()
                .font(.body)
                .foregroundStyle(fg)
                .lineHeight(24)
                .marginBottom(12)

            Heading(1)
                .font(.system(.title3, weight: .semibold))
                .foregroundStyle(fg)
                .marginTop(16)
                .marginBottom(8)

            Heading(2)
                .font(.system(.headline, weight: .semibold))
                .foregroundStyle(fg)
                .marginTop(14)
                .marginBottom(6)

            Heading(3)
                .font(.system(.callout, weight: .semibold))
                .foregroundStyle(fg)
                .marginTop(12)
                .marginBottom(4)

            Link()
                .foregroundStyle(accent)
                .underline(false)

            Code()
                .font(.system(.footnote, design: .monospaced))
                .foregroundStyle(teal)
                .background(inlineFill)

            CodeBlock()
                .font(.system(.footnote, design: .monospaced))
                .foregroundStyle(fg)
                .background(fill)
                .cornerRadius(14)
                .padding(12)
                .marginTop(8)
                .marginBottom(12)

            SyntaxToken(.keyword).foregroundStyle(purple)
            SyntaxToken(.string).foregroundStyle(green)
            SyntaxToken(.number).foregroundStyle(orange)
            SyntaxToken(.constant).foregroundStyle(orange)
            SyntaxToken(.comment).foregroundStyle(muted)
            SyntaxToken(.function).foregroundStyle(blue)
            SyntaxToken(.type).foregroundStyle(blue)
            SyntaxToken(.variable).foregroundStyle(fg)
            SyntaxToken(.property).foregroundStyle(blue)
            SyntaxToken(.tag).foregroundStyle(purple)
            SyntaxToken(.attribute).foregroundStyle(blue)

            Blockquote()
                .foregroundStyle(muted)
                .border(sep, width: 3)
                .gapWidth(10)
                .marginBottom(12)

            List()
                .bulletColor(muted)
                .markerColor(muted)
                .marginBottom(12)

            TaskList()
                .checkedColor(NyteColors.primaryButton(scheme))
                .borderColor(NyteColors.tertiary(scheme))
                .checkmarkColor(.white)

            Table()
                .foregroundStyle(fg)
                .headerForegroundStyle(fg)
                .headerBackground(inlineFill)
                .border(sep, width: 1)
                .cornerRadius(NyteRadii.sm)
                .cellPadding(horizontal: 10, vertical: 7)
                .marginBottom(12)

            ThematicBreak()
                .foregroundStyle(sep)
                .height(1)
                .marginTop(16)
                .marginBottom(16)
        }
    }
}

extension Color {
    init(hex: UInt32, opacity: Double = 1.0) {
        let red = Double((hex >> 16) & 0xFF) / 255.0
        let green = Double((hex >> 8) & 0xFF) / 255.0
        let blue = Double(hex & 0xFF) / 255.0
        self.init(.sRGB, red: red, green: green, blue: blue, opacity: opacity)
    }
}
