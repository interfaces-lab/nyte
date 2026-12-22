struct Intake {
  let files: [ReceivedFile]
  let skipped: Int
  let failed: Int

  var record: [String: Any] {
    ["files": files.map(\.record), "skipped": skipped, "failed": failed]
  }
}
