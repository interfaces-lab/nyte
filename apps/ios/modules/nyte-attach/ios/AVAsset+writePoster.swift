import AVFoundation
import UIKit

extension AVAsset {
  func writePoster(to file: URL, seconds: Double) async -> URL? {
    let generator = AVAssetImageGenerator(asset: self)
    generator.appliesPreferredTrackTransform = true
    generator.maximumSize = CGSize(width: 320, height: 320)
    let at = CMTime(seconds: min(1, max(seconds / 2, 0)), preferredTimescale: 600)

    guard let frame = try? await generator.image(at: at).image,
      let data = UIImage(cgImage: frame).jpegData(compressionQuality: 0.7),
      (try? data.write(to: file, options: .atomic)) != nil
    else { return nil }

    return file
  }
}
