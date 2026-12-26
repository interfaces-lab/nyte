// Renders the symbols the redesigned terminal boards need to icons/sf/chatE-*.png
// at 3x: the status and folder marks in the new blue, and the key bar's symbols
// in the label ink. SF Symbols are licensed for Apple-platform UI and mockups,
// not for redistribution, so the PNGs stay out of git. Run from design/mobile/ios:
//   swift scripts/chat-E-symbols.swift
import AppKit

struct Symbol {
    let file: String
    let name: String
    let points: CGFloat
    let weight: NSFont.Weight
    let color: String
    /// `Glyph` and `StatusGlyph` fit a symbol in a square of its size. UIKit
    /// buttons draw it at its own size.
    let boxed: Bool
    var level: Double? = nil
}

// `role.link` for marks beside blue text, `role.label` for the keys.
let link = "1A6AB6"
let label = "2C2C2B"

let symbols = [
    Symbol(file: "status-working", name: "progress.indicator", points: 20, weight: .semibold, color: link, boxed: true, level: 0.6),
    Symbol(file: "folder", name: "folder.fill", points: 18, weight: .semibold, color: link, boxed: true),
    Symbol(file: "key-left", name: "arrow.left", points: 17, weight: .regular, color: label, boxed: false),
    Symbol(file: "key-right", name: "arrow.right", points: 17, weight: .regular, color: label, boxed: false),
    Symbol(file: "key-up", name: "arrow.up", points: 17, weight: .regular, color: label, boxed: false),
    Symbol(file: "key-down", name: "arrow.down", points: 17, weight: .regular, color: label, boxed: false),
    Symbol(file: "key-hide", name: "keyboard.chevron.compact.down", points: 17, weight: .regular, color: label, boxed: false),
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

for symbol in symbols {
    let configuration = NSImage.SymbolConfiguration(pointSize: symbol.points, weight: symbol.weight)
    let plain = symbol.level.map {
        NSImage(systemSymbolName: symbol.name, variableValue: $0, accessibilityDescription: nil)
    } ?? NSImage(systemSymbolName: symbol.name, accessibilityDescription: nil)

    guard let image = plain?.withSymbolConfiguration(configuration) else {
        FileHandle.standardError.write("No symbol named \(symbol.name)\n".data(using: .utf8)!)
        exit(1)
    }

    let size = symbol.boxed ? NSSize(width: symbol.points, height: symbol.points) : image.size
    let fit = min(1, size.width / image.size.width, size.height / image.size.height)
    let drawn = NSSize(width: image.size.width * fit, height: image.size.height * fit)
    let origin = NSPoint(x: (size.width - drawn.width) / 2, y: (size.height - drawn.height) / 2)
    let bitmap = NSBitmapImageRep(
        bitmapDataPlanes: nil,
        pixelsWide: Int((size.width * scale).rounded(.up)),
        pixelsHigh: Int((size.height * scale).rounded(.up)),
        bitsPerSample: 8,
        samplesPerPixel: 4,
        hasAlpha: true,
        isPlanar: false,
        colorSpaceName: .deviceRGB,
        bytesPerRow: 0,
        bitsPerPixel: 0
    )!
    bitmap.size = size

    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
    image.draw(in: NSRect(origin: origin, size: drawn))
    color(symbol.color).set()
    NSRect(origin: .zero, size: size).fill(using: .sourceAtop)
    NSGraphicsContext.restoreGraphicsState()

    let url = folder.appendingPathComponent("chatE-\(symbol.file).png")
    try bitmap.representation(using: .png, properties: [:])!.write(to: url)
    print("chatE-\(symbol.file).png \(size.width)x\(size.height)")
}
