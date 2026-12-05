import UniformTypeIdentifiers

/// Which of an item's types makes it an attachment, by the types alone, so the pasteboard can be
/// asked without reading it. A video or an image is taken as one. Text and links are not: the field
/// pastes them as text. Other data, such as a PDF or an archive, is a file. A text file is a file
/// only when the item names one, as a drag from Files does.
enum AttachmentType {
  static func choose(from types: [UTType], namesFile: Bool) -> UTType? {
    if let video = types.first(where: { $0.conforms(to: .movie) }) { return video }

    if let image = types.first(where: { $0.conforms(to: .image) }) { return image }

    let data = types.filter { $0.conforms(to: .data) && !$0.conforms(to: .url) }
    let textual = types.contains { $0.conforms(to: .text) || $0.conforms(to: .url) }

    if textual && !namesFile { return nil }

    return data.first { !$0.conforms(to: .text) } ?? data.first
  }
}
