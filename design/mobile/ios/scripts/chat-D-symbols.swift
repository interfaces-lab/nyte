// Renders the symbols the redesigned composer and attachment boards add to
// icons/sf/chatD-*.png at 3x. SF Symbols are licensed for Apple-platform UI
// and mockups, not for redistribution, so the PNGs stay out of git. Run from
// design/mobile/ios:
//   swift scripts/chat-D-symbols.swift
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

let white = "FFFFFF"

let symbols = [
    Symbol(file: "chatD-arrow-up-16-white-bold", name: "arrow.up", points: 16, weight: .bold, color: white, boxed: true),
    Symbol(file: "chatD-stop-fill-12-white", name: "stop.fill", points: 12, weight: .regular, color: white, boxed: true),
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

    let url = folder.appendingPathComponent("\(symbol.file).png")
    try bitmap.representation(using: .png, properties: [:])!.write(to: url)
    print("\(symbol.file).png \(size.width)x\(size.height)")
}
