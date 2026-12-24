// Renders the SF Symbols the mockups use to icons/sf/*.png at 3x.
// SF Symbols are licensed for Apple-platform UI and mockups, not for
// redistribution, so the PNGs stay out of git. Run from design/mobile/ios:
//   swift scripts/sf-symbols.swift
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
let link = "3884D2"
let error = "A63536"
let tertiary = "66635E"
let white = "FFFFFF"
let accent = "3884D2"
let star = "FF9F0A"

let symbols = [
    Symbol(file: "gearshape", name: "gearshape", points: 24, weight: .medium, color: label),
    Symbol(file: "magnifyingglass", name: "magnifyingglass", points: 24, weight: .medium, color: label),
    Symbol(file: "square-and-pencil", name: "square.and.pencil", points: 24, weight: .medium, color: label),
    Symbol(file: "filter", name: "line.3.horizontal.decrease", points: 19, weight: .medium, color: label),
    Symbol(file: "chevron-down", name: "chevron.down", points: 12, weight: .semibold, color: secondary),
    Symbol(file: "laptop", name: "laptopcomputer", points: 16, weight: .regular, color: label),
    Symbol(file: "ellipsis", name: "ellipsis", points: 17, weight: .semibold, color: secondary),
    Symbol(file: "ellipsis-quiet", name: "ellipsis", points: 13, weight: .semibold, color: tertiary),
    Symbol(file: "plus-circle", name: "plus.circle", points: 17, weight: .regular, color: secondary),
    Symbol(file: "chevron-right", name: "chevron.right", points: 13, weight: .semibold, color: tertiary),
    Symbol(file: "square-and-pencil-white", name: "square.and.pencil", points: 22, weight: .medium, color: white),
    Symbol(file: "magnifyingglass-small", name: "magnifyingglass", points: 19, weight: .medium, color: label),
    Symbol(file: "ellipsis-bar", name: "ellipsis", points: 19, weight: .semibold, color: label),
    Symbol(file: "menu-checkmark", name: "checkmark", points: 15, weight: .semibold, color: label),
    Symbol(file: "menu-laptop", name: "laptopcomputer", points: 16, weight: .regular, color: label),
    Symbol(file: "menu-desktop", name: "desktopcomputer", points: 16, weight: .regular, color: label),
    Symbol(file: "menu-qrcode", name: "qrcode.viewfinder", points: 16, weight: .regular, color: label),
    Symbol(file: "menu-plus", name: "plus", points: 16, weight: .regular, color: label),
    Symbol(file: "menu-network", name: "network", points: 16, weight: .regular, color: label),
    Symbol(file: "menu-usage", name: "chart.bar", points: 16, weight: .regular, color: label),
    Symbol(file: "menu-archive", name: "archivebox", points: 16, weight: .regular, color: label),
    Symbol(file: "menu-collapse", name: "rectangle.compress.vertical", points: 16, weight: .regular, color: label),
    Symbol(file: "menu-terminal", name: "apple.terminal", points: 16, weight: .regular, color: label),
    Symbol(file: "bar-eye", name: "eye", points: 19, weight: .medium, color: label),
    Symbol(file: "bar-eye-on", name: "eye.fill", points: 19, weight: .medium, color: accent),
    Symbol(file: "bar-filter-on", name: "line.3.horizontal.decrease", points: 19, weight: .semibold, color: accent),
    Symbol(file: "nav-close", name: "xmark", points: 17, weight: .semibold, color: label),
    Symbol(file: "nav-back", name: "chevron.left", points: 19, weight: .semibold, color: label),
    Symbol(file: "form-check", name: "checkmark", points: 16, weight: .semibold, color: accent),
    Symbol(file: "form-updown", name: "chevron.up.chevron.down", points: 13, weight: .semibold, color: tertiary),
    Symbol(file: "form-star", name: "star.fill", points: 16, weight: .regular, color: star),
    Symbol(file: "form-star-off", name: "star", points: 16, weight: .regular, color: tertiary),
    Symbol(file: "field-search", name: "magnifyingglass", points: 16, weight: .medium, color: tertiary),
    Symbol(file: "folder-link", name: "folder.fill", points: 20, weight: .regular, color: "1A6AB6"),
    Symbol(file: "pin-small", name: "pin.fill", points: 11, weight: .regular, color: secondary),
    Symbol(file: "folder-add", name: "folder.badge.plus", points: 20, weight: .regular, color: "1A6AB6"),
    Symbol(file: "field-mic", name: "mic.fill", points: 16, weight: .regular, color: tertiary),
    Symbol(file: "tile-spending", name: "chart.bar.fill", points: 15, weight: .medium, color: white),
    Symbol(file: "tile-host", name: "desktopcomputer", points: 15, weight: .medium, color: white),
    Symbol(file: "tile-laptop", name: "laptopcomputer", points: 15, weight: .medium, color: white),
    Symbol(file: "tile-add", name: "plus", points: 15, weight: .medium, color: white),
    Symbol(file: "tile-tailscale", name: "globe", points: 15, weight: .medium, color: white),
    Symbol(file: "tile-folders", name: "folder.fill", points: 15, weight: .medium, color: white),
    Symbol(file: "tile-steer", name: "arrow.turn.up.right", points: 15, weight: .medium, color: white),
    Symbol(file: "tile-models", name: "cube.fill", points: 15, weight: .medium, color: white),
    Symbol(file: "tile-notifications", name: "bell.badge.fill", points: 15, weight: .medium, color: white),
    Symbol(file: "tile-agents", name: "cpu", points: 15, weight: .medium, color: white),
    Symbol(file: "tile-storage", name: "internaldrive.fill", points: 15, weight: .medium, color: white),
    Symbol(file: "tile-general", name: "gearshape.fill", points: 15, weight: .medium, color: white),
    Symbol(file: "tile-appearance", name: "circle.lefthalf.filled", points: 15, weight: .medium, color: white),
    Symbol(file: "tile-homebar", name: "dock.rectangle", points: 15, weight: .medium, color: white),
    Symbol(file: "tile-font", name: "textformat", points: 15, weight: .medium, color: white),
    Symbol(file: "tile-chats", name: "message.fill", points: 15, weight: .medium, color: white),
    Symbol(file: "tile-active", name: "eye.fill", points: 15, weight: .medium, color: white),
    Symbol(file: "tile-archived", name: "archivebox.fill", points: 15, weight: .medium, color: white),
    Symbol(file: "tile-compose", name: "square.and.pencil", points: 15, weight: .medium, color: white),
    Symbol(file: "tile-qrcode", name: "qrcode.viewfinder", points: 15, weight: .medium, color: white),
    Symbol(file: "tile-folder", name: "folder.fill", points: 15, weight: .medium, color: white),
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
