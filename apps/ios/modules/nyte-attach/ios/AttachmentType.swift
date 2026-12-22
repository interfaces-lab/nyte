import UniformTypeIdentifiers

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
