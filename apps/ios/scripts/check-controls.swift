// Measures the controls on a booted simulator's screen, from its accessibility tree and a screenshot.
// Fails when a control's ink is under 3:1, its accent fill isn't drawn, or its glyph is the wrong size or off centre.
import AppKit

struct Control {
  let label: String
  let glyph: ClosedRange<Double>
  var accent = false
}

let controls = [
  Control(label: "Settings", glyph: 22...25),
  Control(label: "Search", glyph: 20...23),
  Control(label: "Filter chats", glyph: 20...23),
  Control(label: "Active chats only", glyph: 27...30),
  Control(label: "New chat", glyph: 20...23, accent: true),
  Control(label: "Send message", glyph: 15...18, accent: true),
  Control(label: "Stop response", glyph: 11...14),
]

let accent = SIMD3(0x38, 0x84, 0xD2) / 255.0
let sample = 34.0

func run(_ arguments: String...) -> Data {
  let process = Process()
  let output = Pipe()
  process.executableURL = URL(fileURLWithPath: "/usr/bin/env")
  process.arguments = arguments
  process.standardOutput = output
  process.standardError = FileHandle.nullDevice
  try! process.run()
  let data = output.fileHandleForReading.readDataToEndOfFile()
  process.waitUntilExit()
  guard process.terminationStatus == 0 else {
    print("✗ \(arguments.prefix(3).joined(separator: " ")) failed. Boot a simulator, and install axe with: brew install cameroncooke/axe/axe")
    exit(2)
  }
  return data
}

func luminance(_ c: SIMD3<Double>) -> Double {
  func linear(_ v: Double) -> Double { v <= 0.04045 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4) }
  return 0.2126 * linear(c.x) + 0.7152 * linear(c.y) + 0.0722 * linear(c.z)
}

func contrast(_ a: SIMD3<Double>, _ b: SIMD3<Double>) -> Double {
  let (x, y) = (luminance(a) + 0.05, luminance(b) + 0.05)
  return max(x, y) / min(x, y)
}

func distance(_ a: SIMD3<Double>, _ b: SIMD3<Double>) -> Double {
  let d = a - b
  return (d * d).sum().squareRoot()
}

guard CommandLine.arguments.count >= 2 else {
  print("Usage: pnpm check:controls <SIMULATOR_ID> [<LABEL>...]\n\nName the controls to check when the keyboard covers others. Known: \(controls.map(\.label).joined(separator: ", "))")
  exit(2)
}
let device = CommandLine.arguments[1]
let named = CommandLine.arguments.dropFirst(2)
let shot = FileManager.default.temporaryDirectory.appendingPathComponent("check-controls.png")
_ = run("xcrun", "simctl", "io", device, "screenshot", shot.path)
// NSBitmapImageRep.colorAt converts through the Mac's display profile, so read the pixels in sRGB.
let image = NSBitmapImageRep(data: try! Data(contentsOf: shot))!.cgImage!
let canvas = CGContext(
  data: nil, width: image.width, height: image.height, bitsPerComponent: 8, bytesPerRow: image.width * 4,
  space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
canvas.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
let bytes = canvas.data!.assumingMemoryBound(to: UInt8.self)
func color(_ x: Int, _ y: Int) -> SIMD3<Double> {
  let at = (y * image.width + x) * 4
  return SIMD3(Double(bytes[at]), Double(bytes[at + 1]), Double(bytes[at + 2])) / 255
}
let tree = try! JSONSerialization.jsonObject(with: run("axe", "describe-ui", "--udid", device))

var found: [(label: String, frame: CGRect)] = []
func walk(_ node: Any) {
  if let nodes = node as? [Any] { return nodes.forEach(walk) }
  guard let node = node as? [String: Any], let f = node["frame"] as? [String: Double] else { return }
  let frame = CGRect(x: f["x"]!, y: f["y"]!, width: f["width"]!, height: f["height"]!)
  if let label = node["AXLabel"] as? String { found.append((label, frame)) }
  walk(node["children"] ?? [])
}
walk(tree)
let screen = ((tree as! [[String: Any]])[0]["frame"] as! [String: Double])["width"]!
let scale = Double(image.width) / screen

var failed = false
var seen = 0
for control in controls where named.isEmpty || named.contains(control.label) {
  guard let hit = found.first(where: { ($0.label == control.label || $0.label.hasPrefix(control.label + ",")) && $0.frame.width < 60 }) else { continue }
  seen += 1

  let side = Int(sample * scale)
  let left = Int(hit.frame.midX * scale) - side / 2
  let top = Int(hit.frame.midY * scale) - side / 2
  var pixels: [SIMD3<Double>] = []
  for y in 0..<side {
    for x in 0..<side {
      pixels.append(color(left + x, top + y))
    }
  }
  func radius(_ index: Int) -> Double { hypot(Double(index % side - side / 2), Double(index / side - side / 2)) / scale }
  let inner = pixels.indices.filter { radius($0) < sample / 2 - 0.5 }
  // The ring around the glyph is the fill.
  let ring = inner.filter { radius($0) > sample / 2 - 1.5 }.map { pixels[$0] }.sorted { luminance($0) < luminance($1) }
  let fill = ring[ring.count / 2]
  let ink = inner.map { pixels[$0] }.max { contrast($0, fill) < contrast($1, fill) }!
  let glyph = inner.filter { distance(pixels[$0], ink) < distance(pixels[$0], fill) }
  let xs = glyph.map { Double($0 % side) }, ys = glyph.map { Double($0 / side) }
  let size = max(xs.max()! - xs.min()!, ys.max()! - ys.min()!) / scale + 1 / scale
  let off = max(abs(xs.max()! + xs.min()! - Double(side)), abs(ys.max()! + ys.min()! - Double(side))) / 2 / scale

  var problems: [String] = []
  if contrast(ink, fill) < 3 { problems.append("ink is under 3:1 on its fill") }
  if control.accent, distance(fill, accent) > 0.05 { problems.append("the accent fill isn't drawn") }
  if !control.glyph.contains(size) { problems.append("the glyph should be \(Int(control.glyph.lowerBound)) to \(Int(control.glyph.upperBound))pt") }
  if off > 1.5 { problems.append("the glyph is off centre") }
  failed = failed || !problems.isEmpty
  print(String(format: "%@ %@  %.0fx%.0fpt  glyph %.1fpt  off %.1fpt  contrast %.2f  fill #%02x%02x%02x", problems.isEmpty ? "✓" : "✗", control.label.padding(toLength: 18, withPad: " ", startingAt: 0), hit.frame.width, hit.frame.height, size, off, contrast(ink, fill), Int(fill.x * 255), Int(fill.y * 255), Int(fill.z * 255)))
  problems.forEach { print("    \($0)") }
}
let missing = seen == 0 || seen < named.count
if missing { print("✗ Not every control was found on screen. Open Home or a composer first.") }
exit(failed || missing ? 1 : 0)
