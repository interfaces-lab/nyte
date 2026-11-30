import SwiftUI

private struct Crescent {
    let disc: CGRect
    let bite: CGRect
    let isLeftPair: Bool

    init(disc: CGPoint, discRadius: CGFloat, bite: CGPoint, biteRadius: CGFloat, isLeftPair: Bool) {
        self.disc = CGRect(x: disc.x - discRadius, y: disc.y - discRadius, width: discRadius * 2, height: discRadius * 2)
        self.bite = CGRect(x: bite.x - biteRadius, y: bite.y - biteRadius, width: biteRadius * 2, height: biteRadius * 2)
        self.isLeftPair = isLeftPair
    }
}

struct NyteMark: View {
    let size: CGFloat
    var leftColor: Color = Color(hex: 0xAFC1EE)
    var rightColor: Color = Color(hex: 0xE6EEFF)

    var body: some View {
        Canvas { context, canvasSize in
            let side = min(canvasSize.width, canvasSize.height)
            let scale = CGAffineTransform(translationX: (canvasSize.width - side) / 2, y: (canvasSize.height - side) / 2)
                .scaledBy(x: side / 100, y: side / 100)

            for crescent in Self.crescents {
                let shape = Path(ellipseIn: crescent.disc)
                    .subtracting(Path(ellipseIn: crescent.bite))
                    .applying(scale)
                context.fill(shape, with: .color(crescent.isLeftPair ? leftColor : rightColor))
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }

    private static let crescents = [
        Crescent(
            disc: CGPoint(x: 24.468, y: 27.118), discRadius: 17.563,
            bite: CGPoint(x: 32.143, y: 34.793), biteRadius: 10.855, isLeftPair: true
        ),
        Crescent(
            disc: CGPoint(x: 70.755, y: 22.340), discRadius: 22.340,
            bite: CGPoint(x: 60.991, y: 32.103), biteRadius: 13.807, isLeftPair: false
        ),
        Crescent(
            disc: CGPoint(x: 70.755, y: 77.659), discRadius: 22.340,
            bite: CGPoint(x: 60.991, y: 67.896), biteRadius: 13.807, isLeftPair: false
        ),
        Crescent(
            disc: CGPoint(x: 24.468, y: 72.882), discRadius: 17.563,
            bite: CGPoint(x: 32.143, y: 65.207), biteRadius: 10.855, isLeftPair: true
        ),
    ]
}

struct NyteAppTile: View {
    let size: CGFloat
    var stylized: Bool = false

    private var cornerRadius: CGFloat {
        round(size * 0.268)
    }

    var body: some View {
        ZStack {
            if stylized {
                RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                    .fill(
                        LinearGradient(
                            colors: [Color(hex: 0x232A44), Color(hex: 0x0C1020)],
                            startPoint: .top,
                            endPoint: .bottom
                        )
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                            .stroke(Color.white.opacity(0.14), lineWidth: 1)
                    )
                    .shadow(color: Color(hex: 0x0C1020).opacity(0.24), radius: 10, x: 0, y: 4)
            } else {
                RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                    .fill(Color(hex: 0x0C1020))
            }

            NyteMark(
                size: round(size * 0.748),
                leftColor: Color(hex: 0xAFC1EE).opacity(stylized ? 0.88 : 1.0),
                rightColor: Color(hex: 0xE6EEFF)
            )
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}
