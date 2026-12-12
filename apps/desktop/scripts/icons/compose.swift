// compose <plate.png> <output.png> <canvas> <plate> [--shadow]. See build/ICONS.md.

import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

func fail(_ message: String) -> Never {
  FileHandle.standardError.write(Data("compose: \(message)\n".utf8))
  exit(1)
}

let flags = Set(CommandLine.arguments.dropFirst(5))
let args = CommandLine.arguments
guard args.count >= 5, flags.isSubset(of: ["--shadow"]),
  let canvas = Int(args[3]), let plate = Int(args[4]), canvas > 0, plate > 0, plate <= canvas,
  (canvas - plate) % 2 == 0
else { fail("usage: compose <plate.png> <output.png> <canvas> <plate> [--shadow]") }
let shadow = flags.contains("--shadow")

guard let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: args[1]) as CFURL, nil),
  let image = CGImageSourceCreateImageAtIndex(source, 0, nil)
else { fail("cannot read \(args[1])") }
guard image.width == image.height, image.width % plate == 0 else {
  fail("\(args[1]) is \(image.width)×\(image.height), not a multiple of \(plate)")
}
let k = image.width / plate

let rendered = image.colorSpace ?? CGColorSpace(name: CGColorSpace.displayP3)!
guard let linear = CGColorSpaceCreateLinearized(rendered) else { fail("no linear form of the colour space") }
let encoded = CGColorSpace(name: CGColorSpace.sRGB)!

let big = canvas * k
let inset = (canvas - plate) / 2 * k
var pixels = [Float](repeating: 0, count: big * big * 4)
let floatInfo = CGImageAlphaInfo.premultipliedLast.rawValue | CGBitmapInfo.floatComponents.rawValue
  | CGBitmapInfo.byteOrder32Little.rawValue
pixels.withUnsafeMutableBytes { raw in
  guard
    let context = CGContext(
      data: raw.baseAddress, width: big, height: big, bitsPerComponent: 32,
      bytesPerRow: big * 16, space: linear, bitmapInfo: floatInfo)
  else { fail("cannot make the working canvas") }
  context.interpolationQuality = .none
  context.draw(image, in: CGRect(x: inset, y: inset, width: image.width, height: image.height))
}

if shadow {
  let reach = Float(canvas) * 0.012 * Float(k)
  var mask = [Float](repeating: 0, count: big * big)
  let drop = Int(reach.rounded())
  for y in 0..<big where y - drop >= 0 {
    for x in 0..<big { mask[y * big + x] = pixels[((y - drop) * big + x) * 4 + 3] }
  }
  blur(&mask, size: big, sigma: reach)
  for i in 0..<(big * big) {
    let a = pixels[i * 4 + 3]
    pixels[i * 4 + 3] = a + 0.3 * mask[i] * (1 - a)
  }
}

func blur(_ data: inout [Float], size: Int, sigma: Float) {
  let n: Float = 3
  let ideal = (12 * sigma * sigma / n + 1).squareRoot()
  var lower = Int(ideal.rounded(.down))
  if lower % 2 == 0 { lower -= 1 }
  let upper = lower + 2
  let m = ((12 * sigma * sigma - n * Float(lower * lower) - 4 * n * Float(lower) - 3 * n)
    / (-4 * Float(lower) - 4)).rounded()
  var scratch = [Float](repeating: 0, count: data.count)
  for pass in 0..<3 {
    let radius = ((pass < Int(m) ? lower : upper) - 1) / 2
    boxPass(from: data, to: &scratch, size: size, radius: radius, horizontal: true)
    boxPass(from: scratch, to: &data, size: size, radius: radius, horizontal: false)
  }
}

func boxPass(from src: [Float], to dst: inout [Float], size: Int, radius: Int, horizontal: Bool) {
  let scale = 1 / Float(radius * 2 + 1)
  for line in 0..<size {
    let index: (Int) -> Int = horizontal ? { line * size + $0 } : { $0 * size + line }
    var sum: Float = 0
    for i in -radius...radius where i >= 0 && i < size { sum += src[index(i)] }
    for i in 0..<size {
      dst[index(i)] = sum * scale
      let leaving = i - radius
      let entering = i + radius + 1
      if leaving >= 0 { sum -= src[index(leaving)] }
      if entering < size { sum += src[index(entering)] }
    }
  }
}

var small = [Float](repeating: 0, count: canvas * canvas * 4)
let weight = 1 / Float(k * k)
for y in 0..<canvas {
  for x in 0..<canvas {
    var sum: (Float, Float, Float, Float) = (0, 0, 0, 0)
    for dy in 0..<k {
      var p = ((y * k + dy) * big + x * k) * 4
      for _ in 0..<k {
        sum.0 += pixels[p]
        sum.1 += pixels[p + 1]
        sum.2 += pixels[p + 2]
        sum.3 += pixels[p + 3]
        p += 4
      }
    }
    let o = (y * canvas + x) * 4
    small[o] = sum.0 * weight
    small[o + 1] = sum.1 * weight
    small[o + 2] = sum.2 * weight
    small[o + 3] = sum.3 * weight
  }
}

let output: CGImage = small.withUnsafeMutableBytes { raw in
  guard
    let linearContext = CGContext(
      data: raw.baseAddress, width: canvas, height: canvas, bitsPerComponent: 32,
      bytesPerRow: canvas * 16, space: linear, bitmapInfo: floatInfo),
    let linearImage = linearContext.makeImage(),
    let context = CGContext(
      data: nil, width: canvas, height: canvas, bitsPerComponent: 8, bytesPerRow: 0,
      space: encoded, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
  else { fail("cannot make the output canvas") }
  context.interpolationQuality = .none
  context.draw(linearImage, in: CGRect(x: 0, y: 0, width: canvas, height: canvas))
  guard let result = context.makeImage() else { fail("cannot finish the output") }
  return result
}

guard
  let destination = CGImageDestinationCreateWithURL(
    URL(fileURLWithPath: args[2]) as CFURL, UTType.png.identifier as CFString, 1, nil)
else { fail("cannot write \(args[2])") }
CGImageDestinationAddImage(destination, output, nil)
guard CGImageDestinationFinalize(destination) else { fail("cannot write \(args[2])") }
