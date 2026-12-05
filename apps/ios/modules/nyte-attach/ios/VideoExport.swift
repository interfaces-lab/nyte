import AVFoundation
import UniformTypeIdentifiers

/// Makes one video small enough to send. A video already under `limit` is copied as it is.
/// Anything else exports as an MP4 at the best preset whose estimate leaves room under `limit`,
/// trying the next one down when an export still comes out over it. When none fits, it fails with
/// `tooLarge`, usually from the estimates alone, before any export runs. A cancelled task stops
/// the export and leaves nothing behind.
struct VideoExport {
  /// Best first: 720p and 540p H.264, then Apple's medium and low quality H.264 presets.
  static let presets = [
    AVAssetExportPreset1280x720,
    AVAssetExportPreset960x540,
    AVAssetExportPresetMediumQuality,
    AVAssetExportPresetLowQuality,
  ]

  /// The share of the limit an estimate may use, since the estimate can come in under the result.
  private static let estimateShare = 0.9

  let uri: String
  let limit: Int
  let progress: @Sendable (Double) -> Void

  func run() async throws -> ExportedVideo {
    let source = try await VideoSource.resolve(uri)
    let folder = try AttachmentFolder.make()

    do {
      let seconds = try await source.asset.load(.duration).seconds
      let file = try await write(source, seconds: seconds, into: folder)
      let poster = await AVURLAsset(url: file.file)
        .writePoster(to: folder.appendingPathComponent("poster.jpg"), seconds: seconds)

      return ExportedVideo(file: file, poster: poster, seconds: seconds.isFinite ? seconds : 0)
    } catch {
      AttachmentFolder.remove(folder)
      throw error is CancellationError ? VideoExportError.cancelled : error
    }
  }

  private func write(_ source: VideoSource, seconds: Double, into folder: URL) async throws -> ReceivedFile {
    if let original = (source.asset as? AVURLAsset)?.url, (1...limit).contains(fileSize(original)),
      let copy = try? copyOriginal(original, named: source.name, into: folder)
    {
      return copy
    }

    let output = folder.appendingPathComponent(AttachmentFolder.safeName("\(source.name).mp4"))
    let budget = Int64(Double(limit) * Self.estimateShare)

    for preset in Self.presets {
      try Task.checkCancellation()
      guard let session = AVAssetExportSession(asset: source.asset, presetName: preset) else { continue }
      session.shouldOptimizeForNetworkUse = true

      if seconds.isFinite, seconds > 0 {
        session.timeRange = CMTimeRange(start: .zero, duration: CMTime(seconds: seconds, preferredTimescale: 600))
      }

      let estimate = (try? await session.estimatedOutputFileLengthInBytes) ?? 0

      if estimate > budget { continue }
      try? FileManager.default.removeItem(at: output)
      try await export(session, to: output)
      let file = ReceivedFile(file: output, type: .mpeg4Movie)

      if file.size <= limit { return file }
    }

    throw VideoExportError.tooLarge
  }

  private func export(_ session: AVAssetExportSession, to output: URL) async throws {
    let report = progress
    let watcher = Task {
      for await state in session.states(updateInterval: 0.25) {
        if case .exporting(let progress) = state { report(progress.fractionCompleted) }
      }
    }
    defer { watcher.cancel() }

    try await session.export(to: output, as: .mp4)
  }

  private func copyOriginal(_ original: URL, named name: String, into folder: URL) throws -> ReceivedFile {
    let ext = original.pathExtension.isEmpty ? "mov" : original.pathExtension
    let copy = folder.appendingPathComponent(AttachmentFolder.safeName("\(name).\(ext)"))
    try FileManager.default.copyItem(at: original, to: copy)

    return ReceivedFile(file: copy, type: UTType(filenameExtension: ext))
  }

  private func fileSize(_ file: URL) -> Int {
    (try? file.resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? 0
  }
}
