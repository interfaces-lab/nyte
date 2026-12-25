// Renders the SF Symbols the Home, Folder, Archived chats, Sidebar and notice
// boards add to icons/sf/home-*.png at 3x. Same rules as sf-symbols.swift: the
// PNGs stay out of git. Run from design/mobile/ios:
//   swift scripts/home-symbols.swift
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
let tertiary = "66635E"
let link = "1A6AB6"
let success = "116D3E"
let warning = "955A14"
let white = "FFFFFF"

/// A menu item's image.
func menu(_ file: String, _ name: String) -> Symbol {
    Symbol(file: "menu-\(file)", name: name, points: 16, weight: .regular, color: label)
}

/// The image above an empty state's title, as `ContentUnavailableView` draws it.
func empty(_ file: String, _ name: String) -> Symbol {
    Symbol(file: "empty-\(file)", name: name, points: 44, weight: .regular, color: secondary)
}

/// A row's status glyph (`StatusGlyph`): semibold, in the state's ink.
func status(_ file: String, _ name: String, _ color: String, _ points: CGFloat = 18) -> Symbol {
    Symbol(file: "status-\(file)", name: name, points: points, weight: .semibold, color: color)
}

let symbols = [
    menu("pin", "pin"),
    menu("rename", "pencil"),
    menu("read", "envelope.open"),
    Symbol(file: "host-studio", name: "macstudio", points: 16, weight: .regular, color: label),
    Symbol(file: "host-desktop", name: "desktopcomputer", points: 16, weight: .regular, color: label),
    Symbol(file: "swipe-pin", name: "pin.fill", points: 19, weight: .medium, color: label),
    Symbol(file: "swipe-unarchive", name: "tray.and.arrow.up.fill", points: 19, weight: .medium, color: white),
    Symbol(file: "swipe-archive", name: "archivebox.fill", points: 19, weight: .medium, color: white),
    status("finished", "checkmark.circle", success),
    status("needs-you", "questionmark.bubble.fill", link, 20),
    Symbol(file: "banner-warning", name: "desktopcomputer.trianglebadge.exclamationmark", points: 17, weight: .regular, color: warning),
    empty("tray", "tray.fill"),
    empty("eye", "eye"),
    empty("folder", "folder.fill"),
    empty("retry", "exclamationmark.arrow.circlepath"),
    Symbol(file: "palette-more", name: "arrow.down.circle", points: 20, weight: .semibold, color: secondary),
    Symbol(file: "field-clear", name: "xmark.circle.fill", points: 16, weight: .regular, color: tertiary),
    Symbol(file: "button-compose", name: "square.and.pencil", points: 17, weight: .semibold, color: white),
    Symbol(file: "compose", name: "square.and.pencil", points: 22, weight: .medium, color: label),
    Symbol(file: "chevron-folded", name: "chevron.right", points: 12, weight: .semibold, color: secondary),
    Symbol(file: "pin-header", name: "pin.fill", points: 13, weight: .regular, color: secondary),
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

    let url = folder.appendingPathComponent("home-\(symbol.file).png")
    try bitmap.representation(using: .png, properties: [:])!.write(to: url)
    print("home-\(symbol.file).png \(size.width)x\(size.height)")
}
