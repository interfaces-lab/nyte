// Renders the SF Symbols the pairing, launch and system boards use to
// icons/sf/pairing-*.png at 3x. SF Symbols are licensed for Apple-platform UI
// and mockups, not for redistribution, so the PNGs stay out of git. Run from
// design/mobile/ios:
//   swift scripts/pairing-symbols.swift
import AppKit

/// `level` is the symbol's variable value, for the spinner's fading spokes.
struct Symbol {
    let file: String
    let name: String
    let points: CGFloat
    let weight: NSFont.Weight
    let color: String
    var level: Double? = nil
}

let label = "2C2C2B"
let secondary = "494846"
let accent = "3884D2"
let white = "FFFFFF"

let symbols = [
    // Pairing scanner, always dark.
    Symbol(file: "xmark-white", name: "xmark", points: 17, weight: .semibold, color: white),
    Symbol(file: "clipboard-white", name: "doc.on.clipboard", points: 17, weight: .semibold, color: white),
    // Pair with host and Host link: the system's progress view.
    Symbol(file: "spinner", name: "progress.indicator", points: 20, weight: .regular, color: secondary, level: 0.6),
    // Saved connections unavailable, as `Unavailable` draws its symbol.
    Symbol(file: "unavailable-alert", name: "exclamationmark.circle", points: 48, weight: .regular, color: secondary),
    // Tailscale sign-in: the web sheet's address field.
    Symbol(file: "web-lock", name: "lock.fill", points: 11, weight: .medium, color: secondary),
    Symbol(file: "web-reload", name: "arrow.clockwise", points: 15, weight: .medium, color: label),
    // Live Activity and Dynamic Island: a chat needs you.
    Symbol(file: "hand-accent", name: "hand.raised.fill", points: 16, weight: .regular, color: accent),
    // The Lock Screen iOS draws around the Live Activity.
    Symbol(file: "lock-white", name: "lock.fill", points: 17, weight: .semibold, color: white),
    Symbol(file: "flashlight-white", name: "flashlight.off.fill", points: 20, weight: .regular, color: white),
    Symbol(file: "camera-white", name: "camera.fill", points: 20, weight: .regular, color: white),
    // App Shortcuts: the symbols `NyteShortcuts` names, on tiles.
    Symbol(file: "tile-open-chat", name: "bubble.left.and.bubble.right", points: 15, weight: .medium, color: white),
    Symbol(file: "tile-active-agents", name: "bolt.horizontal", points: 15, weight: .medium, color: white),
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

    let size = image.size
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
    image.draw(in: NSRect(origin: .zero, size: size))
    color(symbol.color).set()
    NSRect(origin: .zero, size: size).fill(using: .sourceAtop)
    NSGraphicsContext.restoreGraphicsState()

    let url = folder.appendingPathComponent("pairing-\(symbol.file).png")
    try bitmap.representation(using: .png, properties: [:])!.write(to: url)
    print("pairing-\(symbol.file).png \(size.width)x\(size.height)")
}
