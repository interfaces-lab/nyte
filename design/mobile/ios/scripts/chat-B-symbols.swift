// Renders the symbols the redesigned asks, subagent and Activity boards tint with the new
// blue to icons/sf/chatB-*.png at 3x. SF Symbols are licensed for Apple-platform UI and
// mockups, not for redistribution, so the PNGs stay out of git. Run from design/mobile/ios:
//   swift scripts/chat-B-symbols.swift
import AppKit

/// A symbol fitted in a square of `points`, as `Glyph` and `StatusGlyph` draw it.
struct Symbol {
    let file: String
    let name: String
    let points: CGFloat
    let weight: NSFont.Weight
    let color: String
    var level: Double? = nil
}

// `role.link` for symbols that sit beside blue text, `role.accent` for filled marks.
let link = "1A6AB6"
let accent = "3884D2"

let symbols = [
    Symbol(file: "status-working", name: "progress.indicator", points: 18, weight: .semibold, color: link, level: 0.6),
    Symbol(file: "status-needs-you", name: "questionmark.bubble.fill", points: 18, weight: .semibold, color: link),
    Symbol(file: "globe", name: "globe", points: 14, weight: .semibold, color: link),
    Symbol(file: "chosen", name: "checkmark.circle.fill", points: 20, weight: .regular, color: accent),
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
    let canvas = NSSize(width: symbol.points, height: symbol.points)
    let fit = min(1, canvas.width / size.width, canvas.height / size.height)
    let drawn = NSSize(width: size.width * fit, height: size.height * fit)
    let origin = NSPoint(x: (canvas.width - drawn.width) / 2, y: (canvas.height - drawn.height) / 2)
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
    image.draw(in: NSRect(origin: origin, size: drawn))
    color(symbol.color).set()
    NSRect(origin: .zero, size: canvas).fill(using: .sourceAtop)
    NSGraphicsContext.restoreGraphicsState()

    let url = folder.appendingPathComponent("chatB-\(symbol.file).png")
    try bitmap.representation(using: .png, properties: [:])!.write(to: url)
    print("chatB-\(symbol.file).png \(canvas.width)x\(canvas.height)")
}
