import Foundation

/// A video ready to send: the file in its own attachment folder, a poster frame beside it when one
/// could be drawn, and how many seconds it runs.
struct ExportedVideo {
  let file: ReceivedFile
  let poster: URL?
  let seconds: Double

  var record: [String: Any] {
    var record = file.record
    record["seconds"] = seconds
    if let poster { record["poster"] = poster.absoluteString }
    return record
  }
}
