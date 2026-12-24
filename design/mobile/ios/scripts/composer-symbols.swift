// Renders the symbols the chat composer, changes, terminal and markup boards
// use to icons/sf/composer-*.png at 3x. SF Symbols are licensed for
// Apple-platform UI and mockups, not for redistribution, so the PNGs stay out
// of git. Run from design/mobile/ios:
//   swift scripts/composer-symbols.swift
import AppKit

struct Symbol {
    let file: String
    let name: String
    let points: CGFloat
    let weight: NSFont.Weight
    let color: String
    /// `SymbolView` fits a symbol in a square of its size. SwiftUI and UIKit
    /// menus draw it at its own size.
    let boxed: Bool
}

let symbols = [
    Symbol(file: "composer-apple-terminal-20-secondary-semibold", name: "apple.terminal", points: 20, weight: .semibold, color: "494846", boxed: true),
    Symbol(file: "composer-apple-terminal-48-secondary-n", name: "apple.terminal", points: 48, weight: .regular, color: "494846", boxed: false),
    Symbol(file: "composer-arrow-clockwise-14-white", name: "arrow.clockwise", points: 14, weight: .regular, color: "FFFFFF", boxed: true),
    Symbol(file: "composer-arrow-clockwise-16-label-n", name: "arrow.clockwise", points: 16, weight: .regular, color: "2C2C2B", boxed: false),
    Symbol(file: "composer-arrow-down-17-blue-n", name: "arrow.down", points: 17, weight: .regular, color: "007AFF", boxed: false),
    Symbol(file: "composer-arrow-left-17-blue-n", name: "arrow.left", points: 17, weight: .regular, color: "007AFF", boxed: false),
    Symbol(file: "composer-arrow-left-17-label-semibold-n", name: "arrow.left", points: 17, weight: .semibold, color: "2C2C2B", boxed: false),
    Symbol(file: "composer-arrow-right-17-blue-n", name: "arrow.right", points: 17, weight: .regular, color: "007AFF", boxed: false),
    Symbol(file: "composer-arrow-triangle-pull-16-label-n", name: "arrow.triangle.pull", points: 16, weight: .regular, color: "2C2C2B", boxed: false),
    Symbol(file: "composer-arrow-turn-down-right-16-label-n", name: "arrow.turn.down.right", points: 16, weight: .regular, color: "2C2C2B", boxed: false),
    Symbol(file: "composer-arrow-up-16-label-bold", name: "arrow.up", points: 16, weight: .bold, color: "2C2C2B", boxed: true),
    Symbol(file: "composer-arrow-up-17-blue-n", name: "arrow.up", points: 17, weight: .regular, color: "007AFF", boxed: false),
    Symbol(file: "composer-arrow-up-right-square-16-label-n", name: "arrow.up.right.square", points: 16, weight: .regular, color: "2C2C2B", boxed: false),
    Symbol(file: "composer-arrow-uturn-backward-16-red-n", name: "arrow.uturn.backward", points: 16, weight: .regular, color: "FF3B30", boxed: false),
    Symbol(file: "composer-arrow-uturn-backward-17-dlabel-semibold-n", name: "arrow.uturn.backward", points: 17, weight: .semibold, color: "F0EFED", boxed: false),
    Symbol(file: "composer-bubble-left-fill-20-secondary-semibold", name: "bubble.left.fill", points: 20, weight: .semibold, color: "494846", boxed: true),
    Symbol(file: "composer-camera-20-label-semibold", name: "camera", points: 20, weight: .semibold, color: "2C2C2B", boxed: true),
    Symbol(file: "composer-checkmark-11-white-bold", name: "checkmark", points: 11, weight: .bold, color: "FFFFFF", boxed: true),
    Symbol(file: "composer-checkmark-15-label-semibold-n", name: "checkmark", points: 15, weight: .semibold, color: "2C2C2B", boxed: false),
    Symbol(file: "composer-checkmark-17-label-semibold-n", name: "checkmark", points: 17, weight: .semibold, color: "2C2C2B", boxed: false),
    Symbol(file: "composer-checkmark-17-white-semibold-n", name: "checkmark", points: 17, weight: .semibold, color: "FFFFFF", boxed: false),
    Symbol(file: "composer-checkmark-circle-20-success-semibold", name: "checkmark.circle", points: 20, weight: .semibold, color: "116D3E", boxed: true),
    Symbol(file: "composer-chevron-down-12-tertiary-n", name: "chevron.down", points: 12, weight: .regular, color: "66635E", boxed: false),
    Symbol(file: "composer-chevron-down-12-tertiary-semibold", name: "chevron.down", points: 12, weight: .semibold, color: "66635E", boxed: true),
    Symbol(file: "composer-chevron-left-17-dlabel-semibold-n", name: "chevron.left", points: 17, weight: .semibold, color: "F0EFED", boxed: false),
    Symbol(file: "composer-chevron-left-17-label-semibold-n", name: "chevron.left", points: 17, weight: .semibold, color: "2C2C2B", boxed: false),
    Symbol(file: "composer-chevron-left-19-label-medium-n", name: "chevron.left", points: 19, weight: .medium, color: "2C2C2B", boxed: false),
    Symbol(file: "composer-chevron-right-12-tertiary-semibold", name: "chevron.right", points: 12, weight: .semibold, color: "66635E", boxed: true),
    Symbol(file: "composer-cpu-48-secondary-n", name: "cpu", points: 48, weight: .regular, color: "494846", boxed: false),
    Symbol(file: "composer-doc-fill-20-error-semibold", name: "doc.fill", points: 20, weight: .semibold, color: "A63536", boxed: true),
    Symbol(file: "composer-doc-fill-20-secondary-semibold", name: "doc.fill", points: 20, weight: .semibold, color: "494846", boxed: true),
    Symbol(file: "composer-doc-fill-20-success-semibold", name: "doc.fill", points: 20, weight: .semibold, color: "116D3E", boxed: true),
    Symbol(file: "composer-doc-on-clipboard-20-label-semibold", name: "doc.on.clipboard", points: 20, weight: .semibold, color: "2C2C2B", boxed: true),
    Symbol(file: "composer-doc-on-doc-16-label-n", name: "doc.on.doc", points: 16, weight: .regular, color: "2C2C2B", boxed: false),
    Symbol(file: "composer-doc-richtext-fill-20-secondary-semibold", name: "doc.richtext.fill", points: 20, weight: .semibold, color: "494846", boxed: true),
    Symbol(file: "composer-doc-richtext-fill-56-gray-light-n", name: "doc.richtext.fill", points: 56, weight: .light, color: "8E8E93", boxed: false),
    Symbol(file: "composer-doc-text-fill-56-gray-light-n", name: "doc.text.fill", points: 56, weight: .light, color: "8E8E93", boxed: false),
    Symbol(file: "composer-doc-zipper-56-gray-light-n", name: "doc.zipper", points: 56, weight: .light, color: "8E8E93", boxed: false),
    Symbol(file: "composer-ellipsis-17-label-semibold-n", name: "ellipsis", points: 17, weight: .semibold, color: "2C2C2B", boxed: false),
    Symbol(file: "composer-ellipsis-19-label-semibold-n", name: "ellipsis", points: 19, weight: .semibold, color: "2C2C2B", boxed: false),
    Symbol(file: "composer-exclamationmark-triangle-14-secondary-semibold", name: "exclamationmark.triangle", points: 14, weight: .semibold, color: "494846", boxed: true),
    Symbol(file: "composer-exclamationmark-triangle-48-secondary-n", name: "exclamationmark.triangle", points: 48, weight: .regular, color: "494846", boxed: false),
    Symbol(file: "composer-eye-16-label-n", name: "eye", points: 16, weight: .regular, color: "2C2C2B", boxed: false),
    Symbol(file: "composer-film-48-gray-light-n", name: "film", points: 48, weight: .light, color: "8E8E93", boxed: false),
    Symbol(file: "composer-folder-14-secondary-n", name: "folder", points: 14, weight: .regular, color: "494846", boxed: false),
    Symbol(file: "composer-folder-badge-plus-48-secondary-n", name: "folder.badge.plus", points: 48, weight: .regular, color: "494846", boxed: false),
    Symbol(file: "composer-folder-fill-18-link-semibold", name: "folder.fill", points: 18, weight: .semibold, color: "3C5F85", boxed: true),
    Symbol(file: "composer-keyboard-14-white", name: "keyboard", points: 14, weight: .regular, color: "FFFFFF", boxed: true),
    Symbol(file: "composer-keyboard-chevron-compact-down-17-blue-n", name: "keyboard.chevron.compact.down", points: 17, weight: .regular, color: "007AFF", boxed: false),
    Symbol(file: "composer-magnifyingglass-17-secondary", name: "magnifyingglass", points: 17, weight: .regular, color: "494846", boxed: true),
    Symbol(file: "composer-magnifyingglass-22-label-n", name: "magnifyingglass", points: 22, weight: .regular, color: "2C2C2B", boxed: false),
    Symbol(file: "composer-mic-24-label", name: "mic", points: 24, weight: .regular, color: "2C2C2B", boxed: true),
    Symbol(file: "composer-minus-circle-17-label-medium-n", name: "minus.circle", points: 17, weight: .medium, color: "2C2C2B", boxed: false),
    Symbol(file: "composer-paperclip-20-label-semibold", name: "paperclip", points: 20, weight: .semibold, color: "2C2C2B", boxed: true),
    Symbol(file: "composer-pencil-14-secondary-semibold", name: "pencil", points: 14, weight: .semibold, color: "494846", boxed: true),
    Symbol(file: "composer-photo-48-gray-light-n", name: "photo", points: 48, weight: .light, color: "8E8E93", boxed: false),
    Symbol(file: "composer-photo-on-rectangle-17-label-semibold-n", name: "photo.on.rectangle", points: 17, weight: .semibold, color: "2C2C2B", boxed: false),
    Symbol(file: "composer-photo-on-rectangle-20-label-semibold", name: "photo.on.rectangle", points: 20, weight: .semibold, color: "2C2C2B", boxed: true),
    Symbol(file: "composer-photo-on-rectangle-angled-20-label", name: "photo.on.rectangle.angled", points: 20, weight: .regular, color: "2C2C2B", boxed: true),
    Symbol(file: "composer-plus-14-dlabel", name: "plus", points: 14, weight: .regular, color: "F0EFED", boxed: true),
    Symbol(file: "composer-plus-16-label-n", name: "plus", points: 16, weight: .regular, color: "2C2C2B", boxed: false),
    Symbol(file: "composer-plus-19-label-medium-n", name: "plus", points: 19, weight: .medium, color: "2C2C2B", boxed: false),
    Symbol(file: "composer-plus-22-label", name: "plus", points: 22, weight: .regular, color: "2C2C2B", boxed: true),
    Symbol(file: "composer-plus-22-tertiary", name: "plus", points: 22, weight: .regular, color: "66635E", boxed: true),
    Symbol(file: "composer-plus-circle-17-label-medium-n", name: "plus.circle", points: 17, weight: .medium, color: "2C2C2B", boxed: false),
    Symbol(file: "composer-progress-indicator-20-link-semibold", name: "progress.indicator", points: 20, weight: .semibold, color: "3C5F85", boxed: true),
    Symbol(file: "composer-questionmark-circle-48-secondary-n", name: "questionmark.circle", points: 48, weight: .regular, color: "494846", boxed: false),
    Symbol(file: "composer-square-and-pencil-22-label-n", name: "square.and.pencil", points: 22, weight: .regular, color: "2C2C2B", boxed: false),
    Symbol(file: "composer-stop-circle-16-label-n", name: "stop.circle", points: 16, weight: .regular, color: "2C2C2B", boxed: false),
    Symbol(file: "composer-stop-fill-12-label", name: "stop.fill", points: 12, weight: .regular, color: "2C2C2B", boxed: true),
    Symbol(file: "composer-stop-fill-12-link", name: "stop.fill", points: 12, weight: .regular, color: "3C5F85", boxed: true),
    Symbol(file: "composer-stop-fill-14-error", name: "stop.fill", points: 14, weight: .regular, color: "A63536", boxed: true),
    Symbol(file: "composer-stop-fill-20-white", name: "stop.fill", points: 20, weight: .regular, color: "FFFFFF", boxed: true),
    Symbol(file: "composer-text-bubble-14-label", name: "text.bubble", points: 14, weight: .regular, color: "2C2C2B", boxed: true),
    Symbol(file: "composer-text-line-last-and-arrowtriangle-forward-16-label-n", name: "text.line.last.and.arrowtriangle.forward", points: 16, weight: .regular, color: "2C2C2B", boxed: false),
    Symbol(file: "composer-trash-16-red-n", name: "trash", points: 16, weight: .regular, color: "FF3B30", boxed: false),
    Symbol(file: "composer-video-fill-14-white-semibold", name: "video.fill", points: 14, weight: .semibold, color: "FFFFFF", boxed: true),
    Symbol(file: "composer-xmark-17-dlabel-semibold-n", name: "xmark", points: 17, weight: .semibold, color: "F0EFED", boxed: false),
    Symbol(file: "composer-xmark-17-label-semibold-n", name: "xmark", points: 17, weight: .semibold, color: "2C2C2B", boxed: false),
    Symbol(file: "composer-xmark-20-white", name: "xmark", points: 20, weight: .regular, color: "FFFFFF", boxed: true),
    Symbol(file: "composer-xmark-9-white-bold", name: "xmark", points: 9, weight: .bold, color: "FFFFFF", boxed: true),
    Symbol(file: "composer-xmark-circle-16-red-n", name: "xmark.circle", points: 16, weight: .regular, color: "FF3B30", boxed: false),
    Symbol(file: "composer-xmark-circle-fill-20-error-semibold", name: "xmark.circle.fill", points: 20, weight: .semibold, color: "A63536", boxed: true),
]

/// The suggestion menu's icons are Central Icons, licensed and kept out of
/// this repository. They come from the app's build: `pnpm --dir apps/ios icons:sync`.
let completionIcons = URL(fileURLWithPath: "../../../apps/ios/build/completion-icons.json")
let completionColor = "494846"
let completionPoints: CGFloat = 28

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

func write(_ file: String, size: NSSize, draw: () -> Void) throws {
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
    draw()
    NSGraphicsContext.restoreGraphicsState()

    let url = folder.appendingPathComponent("\(file).png")
    try bitmap.representation(using: .png, properties: [:])!.write(to: url)
    print("\(file).png \(size.width)x\(size.height)")
}

for symbol in symbols {
    let configuration = NSImage.SymbolConfiguration(pointSize: symbol.points, weight: symbol.weight)

    guard
        let base = NSImage(systemSymbolName: symbol.name, accessibilityDescription: nil),
        let image = base.withSymbolConfiguration(configuration)
    else {
        FileHandle.standardError.write("No symbol named \(symbol.name)\n".data(using: .utf8)!)
        exit(1)
    }

    let size = symbol.boxed ? NSSize(width: symbol.points, height: symbol.points) : image.size
    let fit = min(1, size.width / image.size.width, size.height / image.size.height)
    let drawn = NSSize(width: image.size.width * fit, height: image.size.height * fit)
    let origin = NSPoint(x: (size.width - drawn.width) / 2, y: (size.height - drawn.height) / 2)

    try write(symbol.file, size: size) {
        image.draw(in: NSRect(origin: origin, size: drawn))
        color(symbol.color).set()
        NSRect(origin: .zero, size: size).fill(using: .sourceAtop)
    }
}

if let data = try? Data(contentsOf: completionIcons) {
    let icons = try JSONDecoder().decode([String: String].self, from: data)
    let size = NSSize(width: completionPoints, height: completionPoints)

    for (name, svg) in icons.sorted(by: { $0.key < $1.key }) {
        let inked = svg.replacingOccurrences(of: "currentColor", with: "#\(completionColor)")
        guard let image = NSImage(data: Data(inked.utf8)) else { continue }
        try write("composer-completion-\(name)", size: size) {
            image.draw(in: NSRect(origin: .zero, size: size))
        }
    }
} else {
    FileHandle.standardError.write("No completion icons: run pnpm --dir apps/ios icons:sync\n".data(using: .utf8)!)
}
