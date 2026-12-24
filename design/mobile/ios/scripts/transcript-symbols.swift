// Renders the symbols the transcript half of chat uses to icons/sf/transcript-*.png at 3x.
// SF Symbols are licensed for Apple-platform UI and mockups, not for redistribution, so the
// PNGs stay out of git. Run from design/mobile/ios:
//   swift scripts/transcript-symbols.swift
import AppKit

/// A symbol as the app draws it. `box` is the square `SymbolView` fits a symbol in; without one
/// the image keeps the symbol's own size, as SwiftUI's `Image` and `Label` do.
struct Symbol {
    let file: String
    let name: String
    let points: CGFloat
    let weight: NSFont.Weight
    let color: String
    var box = false
    var level: Double? = nil
}

let label = "2C2C2B"
let secondary = "494846"
let tertiary = "66635E"
let link = "3C5F85"
let error = "A63536"
let success = "116D3E"
let warning = "955A14"
let destructive = "FF3B30"
let nightLabel = "F0EFED"
let nightSecondary = "BCBAB6"

/// `Glyph` and `StatusGlyph`: semibold, fitted in a square.
func glyph(_ file: String, _ name: String, _ size: CGFloat, _ color: String, level: Double? = nil) -> Symbol {
    Symbol(file: file, name: name, points: size, weight: .semibold, color: color, box: true, level: level)
}

/// A menu item's image.
func menu(_ file: String, _ name: String, _ color: String = label) -> Symbol {
    Symbol(file: "menu-\(file)", name: name, points: 16, weight: .regular, color: color)
}

/// The image in a `GlassButton`: body, semibold.
func button(_ file: String, _ name: String, _ color: String = label) -> Symbol {
    Symbol(file: "button-\(file)", name: name, points: 17, weight: .semibold, color: color)
}

let statuses: [(String, String, String, Double?)] = [
    ("working", "progress.indicator", link, 0.6),
    ("retrying", "arrow.clockwise", warning, nil),
    ("needs-you", "questionmark.bubble.fill", link, nil),
    ("failed", "xmark.circle.fill", error, nil),
    ("finished", "checkmark.circle", success, nil),
    ("stopped", "bubble.left.fill", secondary, nil),
    ("stale", "progress.indicator", secondary, 1),
]

let symbols = statuses.map { glyph("status-\($0.0)", $0.1, 18, $0.2, level: $0.3) } + [
    glyph("chevron-right", "chevron.right", 12, tertiary),
    glyph("chevron-down", "chevron.down", 12, tertiary),
    glyph("chevron-up", "chevron.up", 12, tertiary),
    glyph("clock", "clock", 12, secondary),
    glyph("refused", "exclamationmark.circle.fill", 14, error),
    glyph("alert", "exclamationmark.circle.fill", 20, error),
    glyph("doc", "doc", 20, secondary),
    glyph("triangle", "exclamationmark.triangle", 20, secondary),
    glyph("photo", "photo", 20, secondary),
    glyph("key", "key.fill", 14, secondary),
    glyph("globe", "globe", 14, link),
    glyph("eye", "eye", 20, secondary),
    glyph("eye-slash", "eye.slash", 20, secondary),
    glyph("canvas", "rectangle.3.group.fill", 14, secondary),
    glyph("expand", "arrow.up.left.and.arrow.down.right", 14, secondary),
    glyph("xmark", "xmark", 14, secondary),
    glyph("night-photo-failed", "photo.badge.exclamationmark", 20, nightSecondary),
    Symbol(file: "chosen", name: "checkmark.circle.fill", points: 20, weight: .regular, color: link, box: true),
    Symbol(file: "compact", name: "arrow.down.right.and.arrow.up.left", points: 14, weight: .regular, color: label, box: true),
    Symbol(file: "composer-plus", name: "plus", points: 22, weight: .regular, color: label, box: true),
    Symbol(file: "composer-mic", name: "mic", points: 24, weight: .regular, color: label, box: true),
    Symbol(file: "composer-stop", name: "stop.fill", points: 12, weight: .regular, color: label, box: true),
    Symbol(file: "code-copy", name: "doc.on.doc", points: 9.4, weight: .medium, color: label),
    Symbol(file: "lifetime-updown", name: "chevron.up.chevron.down", points: 12, weight: .regular, color: tertiary),
    Symbol(file: "lifetime-warning", name: "exclamationmark.triangle", points: 14, weight: .regular, color: warning),
    Symbol(file: "pill-agents", name: "sparkles", points: 14, weight: .regular, color: label),
    Symbol(file: "pill-needs-you", name: "questionmark.bubble.fill", points: 14, weight: .regular, color: link),
    Symbol(file: "pill-terminal", name: "apple.terminal", points: 14, weight: .regular, color: label),
    Symbol(file: "pill-chevron", name: "chevron.down", points: 12, weight: .regular, color: secondary),
    Symbol(file: "pill-chevron-link", name: "chevron.down", points: 12, weight: .regular, color: link),
    button("arrow-down", "arrow.down"),
    button("arrow-down-link", "arrow.down", link),
    button("stop", "stop.fill"),
    button("stop-danger", "stop.fill", error),
    button("parent", "arrow.up.backward"),
    button("night-xmark", "xmark", nightLabel),
    button("night-share", "square.and.arrow.up", nightLabel),
    button("night-save", "square.and.arrow.down", nightLabel),
    button("night-saved", "checkmark", nightLabel),
    Symbol(file: "unavailable-chat", name: "exclamationmark.bubble", points: 48, weight: .regular, color: secondary),
    Symbol(file: "unavailable-question", name: "questionmark.circle", points: 48, weight: .regular, color: secondary),
    menu("send", "paperplane"),
    menu("edit", "pencil"),
    menu("up", "arrow.up"),
    menu("copy", "doc.on.doc"),
    menu("copy-markdown", "doc.text"),
    menu("remove", "trash", destructive),
    menu("activity", "list.bullet"),
    menu("fork", "arrow.branch"),
    menu("look", "eye"),
    menu("context", "gauge.medium", tertiary),
    menu("context-high", "gauge.high", tertiary),
    menu("model", "cpu"),
    menu("pin", "pin"),
    menu("unpin", "pin.slash"),
    menu("submenu", "chevron.right", tertiary),
    menu("stop", "stop.circle", destructive),
    menu("stop-all", "stop.fill", destructive),
    menu("working", "progress.indicator"),
    menu("needs-you", "questionmark.bubble.fill"),
    menu("retrying", "arrow.clockwise"),
    menu("failed", "xmark.circle.fill"),
    menu("finished", "checkmark.circle"),
    menu("finished-quiet", "checkmark.circle", tertiary),
    menu("stopped", "bubble.left.fill"),
    Symbol(file: "system-share", name: "square.and.arrow.up", points: 18, weight: .medium, color: label),
    Symbol(file: "system-search", name: "magnifyingglass", points: 18, weight: .medium, color: label),
    Symbol(file: "system-forward", name: "chevron.right", points: 19, weight: .medium, color: "B4B4B6"),
    Symbol(file: "system-back", name: "chevron.left", points: 19, weight: .medium, color: "B4B4B6"),
    Symbol(file: "system-reload", name: "arrow.clockwise", points: 15, weight: .medium, color: label),
    Symbol(file: "system-page", name: "list.bullet.below.rectangle", points: 15, weight: .medium, color: label),
    Symbol(file: "system-safari", name: "safari", points: 19, weight: .medium, color: label),
    Symbol(file: "edit-more", name: "chevron.right", points: 13, weight: .semibold, color: label),
]

func color(_ hex: String) -> NSColor {
    let value = UInt32(hex, radix: 16)!

    return NSColor(
        srgbRed: CGFloat((value >> 16) & 0xFF) / 255,
        green: CGFloat((value >> 8) & 0xFF) / 255,
        blue: CGFloat(value & 0xFF) / 255,
        alpha: 1
    )
}

let scale: CGFloat = 3
let folder = URL(fileURLWithPath: "icons/sf", isDirectory: true)
try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)

func write(_ file: String, canvas: NSSize, tint: String?, draw: () -> Void) throws {
    let bitmap = NSBitmapImageRep(
        bitmapDataPlanes: nil,
        pixelsWide: Int((canvas.width * scale).rounded(.up)),
        pixelsHigh: Int((canvas.height * scale).rounded(.up)),
        bitsPerSample: 8,
        samplesPerPixel: 4,
        hasAlpha: true,
        isPlanar: false,
        colorSpaceName: .deviceRGB,
        bytesPerRow: 0,
        bitsPerPixel: 0
    )!
    bitmap.size = canvas

    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
    draw()
    if let tint {
        color(tint).set()
        NSRect(origin: .zero, size: canvas).fill(using: .sourceAtop)
    }
    NSGraphicsContext.restoreGraphicsState()

    let url = folder.appendingPathComponent("transcript-\(file).png")
    try bitmap.representation(using: .png, properties: [:])!.write(to: url)
    print("transcript-\(file).png \(canvas.width)x\(canvas.height)")
}

func fail(_ message: String) -> Never {
    FileHandle.standardError.write("\(message)\n".data(using: .utf8)!)
    exit(1)
}

for symbol in symbols {
    let configuration = NSImage.SymbolConfiguration(pointSize: symbol.points, weight: symbol.weight)
    let plain = symbol.level.map {
        NSImage(systemSymbolName: symbol.name, variableValue: $0, accessibilityDescription: nil)
    } ?? NSImage(systemSymbolName: symbol.name, accessibilityDescription: nil)

    guard let image = plain?.withSymbolConfiguration(configuration) else { fail("No symbol named \(symbol.name)") }

    let size = image.size
    let canvas = symbol.box ? NSSize(width: symbol.points, height: symbol.points) : size
    let fit = min(1, canvas.width / size.width, canvas.height / size.height)
    let drawn = NSSize(width: size.width * fit, height: size.height * fit)
    let origin = NSPoint(x: (canvas.width - drawn.width) / 2, y: (canvas.height - drawn.height) / 2)

    try write(symbol.file, canvas: canvas, tint: symbol.color) {
        image.draw(in: NSRect(origin: origin, size: drawn))
    }
}

// The two activity icons are paths in the app, so read them from there and keep no copy.
let activity = "../../../apps/ios/src/ui/activity-icon.tsx"
let source = try String(contentsOfFile: activity, encoding: .utf8)

for (kind, width) in [("tool", 2.2), ("changes", 1.8)] {
    let pattern = try NSRegularExpression(pattern: "\\b\(kind):\\s*\"([^\"]+)\"")
    let whole = NSRange(source.startIndex..., in: source)

    guard
        let match = pattern.firstMatch(in: source, range: whole),
        let range = Range(match.range(at: 1), in: source)
    else { fail("No \(kind) path in \(activity)") }

    let svg = """
    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="\(source[range])" \
    fill="none" stroke="#\(secondary)" stroke-width="\(width)" stroke-linecap="round" stroke-linejoin="round"/></svg>
    """

    guard let image = NSImage(data: Data(svg.utf8)) else { fail("Couldn't draw \(kind)") }

    let canvas = NSSize(width: 18, height: 18)
    try write("activity-\(kind)", canvas: canvas, tint: nil) {
        image.draw(in: NSRect(origin: .zero, size: canvas))
    }
}
