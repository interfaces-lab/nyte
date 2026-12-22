actor VideoExports {
  private var running: [String: Task<ExportedVideo, Error>] = [:]
  private var cancelledEarly: Set<String> = []

  func run(_ job: String, _ export: VideoExport) async throws -> ExportedVideo {
    if cancelledEarly.remove(job) != nil { throw VideoExportError.cancelled }
    let task = Task { try await export.run() }
    running[job] = task
    defer { running[job] = nil }

    return try await task.value
  }

  func cancel(_ job: String) {
    if let task = running[job] {
      task.cancel()
    } else {
      cancelledEarly.insert(job)
    }
  }
}
