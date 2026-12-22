import ExpoModulesCore

enum VideoExportError: Error {
  case tooLarge
  case source(String)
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
