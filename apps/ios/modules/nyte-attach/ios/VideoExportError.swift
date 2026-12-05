import ExpoModulesCore

/// Why a video couldn't be made ready to send. Each maps to an error code the app words itself.
enum VideoExportError: Error {
  /// Even the smallest export is over the limit.
  case tooLarge
  /// The video couldn't be found or opened.
  case source(String)
  /// The removal of its chip cancelled it.
  case cancelled

  var exception: Exception {
    switch self {
    case .tooLarge:
      return Exception(name: "VideoTooLarge", description: "The video is over the upload limit even at the lowest quality.", code: "ERR_VIDEO_TOO_LARGE")
    case .source(let reason):
      return Exception(name: "VideoSource", description: reason, code: "ERR_VIDEO_SOURCE")
    case .cancelled:
      return Exception(name: "VideoCancelled", description: "The export was cancelled.", code: "ERR_VIDEO_CANCELLED")
    }
  }
}
