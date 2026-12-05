import Foundation
import UniformTypeIdentifiers

/// An attachment kept in `AttachmentFolder`, described the way the Files picker describes its
/// copies: the URI, the name, the MIME type and the byte count.
struct ReceivedFile {
  let file: URL
  let mime: String
  let size: Int

  init(file: URL, type: UTType?) {
    self.file = file
    self.mime = ReceivedFile.mime(of: file, type: type)
    self.size = (try? file.resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? 0
  }

  var record: [String: Any] {
    ["uri": file.absoluteString, "name": file.lastPathComponent, "mime": mime, "size": size]
  }

  /// The MIME type of the type it arrived as, else of its extension. Text without a registered
  /// MIME type is `text/plain`, anything else unknown `application/octet-stream`.
  private static func mime(of file: URL, type: UTType?) -> String {
    let named = UTType(filenameExtension: file.pathExtension)

    if let mime = type?.preferredMIMEType ?? named?.preferredMIMEType { return mime }

    if type?.conforms(to: .text) == true || named?.conforms(to: .text) == true { return "text/plain" }

    return "application/octet-stream"
  }
}
