/// What a paste or a drop brought: the attachments kept, the ones past the room left (`skipped`),
/// and the ones that couldn't be loaded (`failed`).
struct Intake {
  let files: [ReceivedFile]
  let skipped: Int
  let failed: Int

  var record: [String: Any] {
    ["files": files.map(\.record), "skipped": skipped, "failed": failed]
  }
}
