import CoreGraphics

enum BoxGlyphs {
  static func covers(_ code: UInt32) -> Bool {
    (0x2500...0x259F).contains(code) || (0xE0B0...0xE0BF).contains(code)
  }

  static func draw(_ code: UInt32, in box: CGRect, thickness: CGFloat, context: CGContext) {
    switch code {
    case 0x256D...0x2570: arc(code, box, thickness, context)
    case 0x2571...0x2573: diagonal(code, box, thickness, context)
    case 0x2500...0x257F: lines(code, box, thickness, context)
    case 0x2580...0x259F: block(code, box, context)
    case 0xE0B0...0xE0B7: powerline(code, box, thickness, context)
    case 0xE0B8...0xE0BF: slant(code, box, thickness, context)
    default: break
    }
  }

  private static let weights: [[Int]] =
    [
      "0101 0202 1010 2020 0101 0202 1010 2020 0101 0202 1010 2020 0110 0210 0120 0220",
      "0011 0012 0021 0022 1100 1200 2100 2200 1001 1002 2001 2002 1110 1210 2110 1120",
      "2120 2210 1220 2220 1011 1012 2011 1021 2021 2012 1022 2022 0111 0112 0211 0212",
      "0121 0122 0221 0222 1101 1102 1201 1202 2101 2102 2201 2202 1111 1112 1211 1212",
      "2111 1121 2121 2112 2211 1122 1221 2212 1222 2122 2221 2222 0101 0202 1010 2020",
      "0303 3030 0310 0130 0330 0013 0031 0033 1300 3100 3300 1003 3001 3003 1310 3130",
      "3330 1013 3031 3033 0313 0131 0333 1303 3101 3303 1313 3131 3333 0110 0011 1001",
      "1100 0000 0000 0000 0001 1000 0100 0010 0002 2000 0200 0020 0201 1020 0102 2010",
    ]
    .flatMap { $0.split(separator: " ") }
    .map { $0.compactMap(\.wholeNumberValue) }

  private static func dashes(_ code: UInt32) -> Int? {
    switch code {
    case 0x2504...0x2507: 3
    case 0x2508...0x250B: 4
    case 0x254C...0x254F: 2
    default: nil
    }
  }

  private static func lines(_ code: UInt32, _ box: CGRect, _ t: CGFloat, _ context: CGContext) {
    let weight = weights[Int(code - 0x2500)]
    let (up, right, down, left) = (weight[0], weight[1], weight[2], weight[3])
    if let count = dashes(code) {
      dashed(box, count: count, stroke: t * CGFloat(max(up, right)), vertical: up != 0, context)
      return
    }

    let (w, h) = (box.width, box.height)
    let lightX = ((w - t) / 2).rounded(.down)
    let heavyX = ((w - 2 * t) / 2).rounded(.down)
    let lightY = ((h - t) / 2).rounded(.down)
    let heavyY = ((h - 2 * t) / 2).rounded(.down)
    let doubleAcross = left == 3 || right == 3
    let doubleDown = up == 3 || down == 3

    let upBottom: CGFloat =
      left == 2 || right == 2
      ? heavyY + 2 * t
      : left != right || down == up
        ? (doubleAcross ? lightY + 2 * t : lightY + t)
        : left == 0 && right == 0 ? lightY + t : lightY
    let downTop: CGFloat =
      left == 2 || right == 2
      ? heavyY
      : left != right || up == down
        ? (doubleAcross ? lightY - t : lightY)
        : left == 0 && right == 0 ? lightY : lightY + t
    let leftRight: CGFloat =
      up == 2 || down == 2
      ? heavyX + 2 * t
      : up != down || left == right
        ? (doubleDown ? lightX + 2 * t : lightX + t)
        : up == 0 && down == 0 ? lightX + t : lightX
    let rightLeft: CGFloat =
      up == 2 || down == 2
      ? heavyX
      : up != down || right == left
        ? (doubleDown ? lightX - t : lightX)
        : up == 0 && down == 0 ? lightX : lightX + t

    func fill(_ x0: CGFloat, _ y0: CGFloat, _ x1: CGFloat, _ y1: CGFloat) {
      guard x1 > x0, y1 > y0 else { return }
      context.fill(CGRect(x: box.minX + x0, y: box.minY + y0, width: x1 - x0, height: y1 - y0))
    }

    switch up {
    case 1: fill(lightX, 0, lightX + t, upBottom)
    case 2: fill(heavyX, 0, heavyX + 2 * t, upBottom)
    case 3:
      fill(lightX - t, 0, lightX, left == 3 ? lightY : upBottom)
      fill(lightX + t, 0, lightX + 2 * t, right == 3 ? lightY : upBottom)
    default: break
    }
    switch right {
    case 1: fill(rightLeft, lightY, w, lightY + t)
    case 2: fill(rightLeft, heavyY, w, heavyY + 2 * t)
    case 3:
      fill(up == 3 ? lightX + t : rightLeft, lightY - t, w, lightY)
      fill(down == 3 ? lightX + t : rightLeft, lightY + t, w, lightY + 2 * t)
    default: break
    }
    switch down {
    case 1: fill(lightX, downTop, lightX + t, h)
    case 2: fill(heavyX, downTop, heavyX + 2 * t, h)
    case 3:
      fill(lightX - t, left == 3 ? lightY + t : downTop, lightX, h)
      fill(lightX + t, right == 3 ? lightY + t : downTop, lightX + 2 * t, h)
    default: break
    }
    switch left {
    case 1: fill(0, lightY, leftRight, lightY + t)
    case 2: fill(0, heavyY, leftRight, heavyY + 2 * t)
    case 3:
      fill(0, lightY - t, up == 3 ? lightX : leftRight, lightY)
      fill(0, lightY + t, down == 3 ? lightX : leftRight, lightY + 2 * t)
    default: break
    }
  }

  private static func dashed(
    _ box: CGRect, count: Int, stroke: CGFloat, vertical: Bool, _ context: CGContext
  ) {
    let length = vertical ? box.height : box.width
    let gap = max(1, (length / CGFloat(count * 3)).rounded())
    let offset = (((vertical ? box.width : box.height) - stroke) / 2).rounded(.down)
    for index in 0..<count {
      let start = (CGFloat(index) * length / CGFloat(count) + gap / 2).rounded()
      let end = (CGFloat(index + 1) * length / CGFloat(count) - gap / 2).rounded()
      context.fill(
        vertical
          ? CGRect(x: box.minX + offset, y: box.minY + start, width: stroke, height: end - start)
          : CGRect(x: box.minX + start, y: box.minY + offset, width: end - start, height: stroke))
    }
  }

  private static func arc(_ code: UInt32, _ box: CGRect, _ t: CGFloat, _ context: CGContext) {
    let center = CGPoint(
      x: box.minX + ((box.width - t) / 2).rounded(.down) + t / 2,
      y: box.minY + ((box.height - t) / 2).rounded(.down) + t / 2)
    let top = code == 0x256F || code == 0x2570
    let edge = code == 0x256D || code == 0x2570 ? box.maxX : box.minX
    context.setLineWidth(t)
    context.setLineCap(.butt)
    context.beginPath()
    context.move(to: CGPoint(x: center.x, y: top ? box.minY : box.maxY))
    context.addArc(
      tangent1End: center, tangent2End: CGPoint(x: edge, y: center.y),
      radius: min(box.width, box.height) / 2)
    context.addLine(to: CGPoint(x: edge, y: center.y))
    context.strokePath()
  }

  private static func diagonal(_ code: UInt32, _ box: CGRect, _ t: CGFloat, _ context: CGContext) {
    context.setLineWidth(t)
    context.setLineCap(.square)
    context.beginPath()
    if code != 0x2572 {
      context.move(to: CGPoint(x: box.maxX, y: box.minY))
      context.addLine(to: CGPoint(x: box.minX, y: box.maxY))
    }
    if code != 0x2571 {
      context.move(to: CGPoint(x: box.minX, y: box.minY))
      context.addLine(to: CGPoint(x: box.maxX, y: box.maxY))
    }
    context.strokePath()
  }

  private static func block(_ code: UInt32, _ box: CGRect, _ context: CGContext) {
    func fill(_ x0: Int, _ y0: Int, _ x1: Int, _ y1: Int) {
      let left = box.minX + (box.width * CGFloat(x0) / 8).rounded()
      let top = box.minY + (box.height * CGFloat(y0) / 8).rounded()
      let right = box.minX + (box.width * CGFloat(x1) / 8).rounded()
      let bottom = box.minY + (box.height * CGFloat(y1) / 8).rounded()
      context.fill(CGRect(x: left, y: top, width: right - left, height: bottom - top))
    }

    switch code {
    case 0x2580: fill(0, 0, 8, 4)
    case 0x2581...0x2588: fill(0, 8 - Int(code - 0x2580), 8, 8)
    case 0x2589...0x258F: fill(0, 0, 8 - Int(code - 0x2588), 8)
    case 0x2590: fill(4, 0, 8, 8)
    case 0x2591...0x2593:
      context.saveGState()
      context.setAlpha(CGFloat(code - 0x2590) * 0.25)
      fill(0, 0, 8, 8)
      context.restoreGState()
    case 0x2594: fill(0, 0, 8, 1)
    case 0x2595: fill(7, 0, 8, 8)
    default:
      let quadrants = [4, 8, 1, 13, 9, 7, 11, 2, 6, 14][Int(code - 0x2596)]
      if quadrants & 1 != 0 { fill(0, 0, 4, 4) }
      if quadrants & 2 != 0 { fill(4, 0, 8, 4) }
      if quadrants & 4 != 0 { fill(0, 4, 4, 8) }
      if quadrants & 8 != 0 { fill(4, 4, 8, 8) }
    }
  }

  private static func powerline(_ code: UInt32, _ box: CGRect, _ t: CGFloat, _ context: CGContext) {
    let kind = Int(code - 0xE0B0)
    let solid = kind % 2 == 0
    let pointsRight = kind % 4 < 2
    let inset = solid ? 0 : t / 2
    let base = pointsRight ? box.minX : box.maxX
    let reach = (box.width - inset) * (pointsRight ? 1 : -1)
    let path = CGMutablePath()
    path.move(to: CGPoint(x: base, y: box.minY + inset))
    if kind < 4 {
      path.addLine(to: CGPoint(x: base + reach, y: box.midY))
      path.addLine(to: CGPoint(x: base, y: box.maxY - inset))
    } else {
      path.addCurve(
        to: CGPoint(x: base, y: box.maxY - inset),
        control1: CGPoint(x: base + reach * 4 / 3, y: box.minY + inset),
        control2: CGPoint(x: base + reach * 4 / 3, y: box.maxY - inset))
    }
    context.addPath(path)
    if solid {
      context.fillPath()
    } else {
      context.setLineWidth(t)
      context.strokePath()
    }
  }

  private static func slant(_ code: UInt32, _ box: CGRect, _ t: CGFloat, _ context: CGContext) {
    let (topLeft, topRight) = (box.origin, CGPoint(x: box.maxX, y: box.minY))
    let (bottomLeft, bottomRight) = (CGPoint(x: box.minX, y: box.maxY), CGPoint(x: box.maxX, y: box.maxY))
    let kind = Int(code - 0xE0B8)
    if kind % 2 == 0 {
      let corners = [
        [topLeft, bottomLeft, bottomRight], [topRight, bottomRight, bottomLeft],
        [topLeft, topRight, bottomLeft], [topLeft, topRight, bottomRight],
      ][kind / 2]
      context.beginPath()
      context.addLines(between: corners)
      context.closePath()
      context.fillPath()
    } else {
      context.setLineWidth(t)
      context.beginPath()
      context.addLines(between: kind == 1 || kind == 7 ? [topLeft, bottomRight] : [topRight, bottomLeft])
      context.strokePath()
    }
  }
}
