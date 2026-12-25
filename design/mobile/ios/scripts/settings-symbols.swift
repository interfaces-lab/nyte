// Renders the SF Symbols the settings, hosts and spending boards use to
// icons/sf/settings-*.png at 3x. SF Symbols are licensed for Apple-platform UI
// and mockups, not for redistribution, so the PNGs stay out of git. Run from
// design/mobile/ios:
//   swift scripts/settings-symbols.swift
import AppKit

struct Symbol {
    let file: String
    let name: String
    let points: CGFloat
    let weight: NSFont.Weight
    let color: String
}

let label = "2C2C2B"
let secondary = "494846"
let link = "1A6AB6"
let error = "A63536"
let white = "FFFFFF"

/// A swipe action's image: body, medium, in the action's ink.
func swipe(_ file: String, _ name: String, _ color: String = white) -> Symbol {
    Symbol(file: "settings-swipe-\(file)", name: name, points: 17, weight: .medium, color: color)
}

/// The image of a button row in a form card, in the link color.
func row(_ file: String, _ name: String) -> Symbol {
    Symbol(file: "settings-row-\(file)", name: name, points: 17, weight: .regular, color: link)
}

let symbols = [
    Symbol(file: "settings-info-link", name: "info.circle", points: 17, weight: .regular, color: link),
    swipe("pencil", "pencil"),
    swipe("trash", "trash"),
    swipe("pin", "pin", label),
    swipe("unpin", "pin.slash", label),
    swipe("trust", "checkmark.shield"),
    swipe("untrust", "shield.slash"),
    Symbol(file: "settings-menu-clipboard", name: "doc.on.clipboard", points: 16, weight: .regular, color: label),
    Symbol(file: "settings-swap", name: "arrow.up.arrow.down", points: 15, weight: .semibold, color: secondary),
    Symbol(file: "settings-empty-folder", name: "folder", points: 48, weight: .regular, color: secondary),
    row("key", "person.badge.key"),
    row("qrcode", "qrcode.viewfinder"),
    row("copy", "doc.on.doc"),
    row("pencil", "pencil"),
    row("switch", "arrow.left.arrow.right"),
    Symbol(file: "settings-fix-key", name: "person.badge.key.fill", points: 17, weight: .regular, color: label),
    Symbol(file: "settings-fix-qrcode", name: "qrcode.viewfinder", points: 17, weight: .regular, color: label),
    Symbol(file: "settings-status-warning", name: "exclamationmark.circle.fill", points: 13, weight: .regular, color: error),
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

    guard
        let base = NSImage(systemSymbolName: symbol.name, accessibilityDescription: nil),
        let image = base.withSymbolConfiguration(configuration)
    else {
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

    let url = folder.appendingPathComponent("\(symbol.file).png")
    try bitmap.representation(using: .png, properties: [:])!.write(to: url)
    print("\(symbol.file).png \(size.width)x\(size.height)")
}
