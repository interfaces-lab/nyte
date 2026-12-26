// Renders the symbols the redesigned chat and transcript boards add to
// icons/sf/chatA-*.png at 3x. SF Symbols are licensed for Apple-platform UI and
// mockups, not for redistribution, so the PNGs stay out of git. Run from
// design/mobile/ios:
//   swift scripts/chat-A-symbols.swift
import AppKit

/// `box` fits the symbol in a square of `points`, as `SymbolView` does. `level`
/// is the variable value of a symbol such as `progress.indicator`.
struct Symbol {
    let file: String
    let name: String
    let points: CGFloat
    let weight: NSFont.Weight
    let color: String
    var box = false
    var level: Double? = nil
}

let white = "FFFFFF"

// The arrow of the "Answer question" pill, which is filled with the accent.
let symbols = [
    Symbol(file: "button-arrow-down-white", name: "arrow.down", points: 17, weight: .semibold, color: white),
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
    let base = symbol.level.map {
        NSImage(systemSymbolName: symbol.name, variableValue: $0, accessibilityDescription: nil)
    } ?? NSImage(systemSymbolName: symbol.name, accessibilityDescription: nil)

    guard let image = base?.withSymbolConfiguration(configuration) else {
        FileHandle.standardError.write("No symbol named \(symbol.name)\n".data(using: .utf8)!)
        exit(1)
    }

    let size = image.size
    let canvas = symbol.box ? NSSize(width: symbol.points, height: symbol.points) : size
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

    let url = folder.appendingPathComponent("chatA-\(symbol.file).png")
    try bitmap.representation(using: .png, properties: [:])!.write(to: url)
    print("chatA-\(symbol.file).png \(canvas.width)x\(canvas.height)")
}
