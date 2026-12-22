import Foundation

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
