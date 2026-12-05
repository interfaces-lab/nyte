import AVFoundation
import Photos

/// A video to export, with the name it goes by: a Photos asset by its `ph://` identifier, which
/// Photos may first fetch from iCloud, or a file the composer kept.
struct VideoSource {
  let asset: AVAsset
  /// The name without its extension, such as `IMG_0042`.
  let name: String

  static func resolve(_ uri: String) async throws -> VideoSource {
    if uri.hasPrefix("ph://") { return try await library(String(uri.dropFirst("ph://".count))) }

    guard let url = URL(string: uri), url.isFileURL, AttachmentFolder.contains(url) else {
      throw VideoExportError.source("Only a Photos video or a file the composer kept can be exported.")
    }

    return VideoSource(asset: AVURLAsset(url: url), name: url.deletingPathExtension().lastPathComponent)
  }

  private static func library(_ identifier: String) async throws -> VideoSource {
    guard let asset = PHAsset.fetchAssets(withLocalIdentifiers: [identifier], options: nil).firstObject,
      asset.mediaType == .video
    else {
      throw VideoExportError.source("This video is no longer in the photo library.")
    }

    let resource = PHAssetResource.assetResources(for: asset).first { $0.type == .video }
    let name = resource.map { ($0.originalFilename as NSString).deletingPathExtension } ?? "Video"
    let options = PHVideoRequestOptions()
    options.isNetworkAccessAllowed = true
    options.version = .current
    options.deliveryMode = .highQualityFormat

    let video: AVAsset = try await withCheckedThrowingContinuation { continuation in
      PHImageManager.default().requestAVAsset(forVideo: asset, options: options) { video, _, info in
        if let video {
          continuation.resume(returning: video)
        } else {
          let error = info?[PHImageErrorKey] as? Error
          continuation.resume(throwing: error ?? VideoExportError.source("Photos couldn't open this video."))
        }
      }
    }

    return VideoSource(asset: video, name: name)
  }
}
