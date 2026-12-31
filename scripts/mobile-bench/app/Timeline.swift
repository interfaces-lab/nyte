import Foundation
import QuartzCore
import UIKit

/// Writes when each step of a launch happened to Documents/timeline.ndjson. Appended to the app's
/// sources by build.sh, in a copy of the checkout: no build of the app itself has it.
final class Timeline: @unchecked Sendable {
  static let shared = Timeline()

  private let file = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
    .appendingPathComponent("timeline.ndjson")
  private let writer = DispatchQueue(label: "dev.nyte.bench")
  private var link: CADisplayLink?
  private var waiting: [String: CFTimeInterval] = [:]
  private var drawn = Set<String>()

  static func setting(_ name: String) -> String {
    ProcessInfo.processInfo.environment["NYTE_BENCH_\(name)"] ?? ""
  }

  static func mark(_ name: String) {
    let at = CACurrentMediaTime()
    DispatchQueue.main.async { shared.write(name, at) }
  }

  /// Marks the commit that drew this, as "<name> laid out", and the first display refresh after it, once until the
  /// app leaves. A simulator can skip refreshes for 100 ms, which only the second of them shows.
  static func drew(_ name: String) {
    let at = CACurrentMediaTime()
    DispatchQueue.main.async { shared.await(name, at) }
  }

  private init() {
    var process = kinfo_proc()
    var size = MemoryLayout<kinfo_proc>.size
    var query: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, getpid()]
    if sysctl(&query, 4, &process, &size, nil, 0) == 0 {
      let start = process.kp_proc.p_un.__p_starttime
      let age = Date().timeIntervalSince1970 - Double(start.tv_sec) - Double(start.tv_usec) / 1e6
      write("process", CACurrentMediaTime() - age)
    }
    let center = NotificationCenter.default
    center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { _ in
      self.waiting.removeAll()
      self.drawn.removeAll()
      self.write("background", CACurrentMediaTime())
    }
    center.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { _ in
      self.write("foreground", CACurrentMediaTime())
    }
  }

  private func await(_ name: String, _ at: CFTimeInterval) {
    guard drawn.insert(name).inserted else { return }
    write("\(name) laid out", at)
    waiting[name] = at
    guard link == nil else { return }
    let link = CADisplayLink(target: self, selector: #selector(refreshed))
    link.add(to: .main, forMode: .common)
    self.link = link
  }

  @objc private func refreshed(_ link: CADisplayLink) {
    for (name, at) in waiting where link.timestamp >= at {
      write(name, link.timestamp)
      waiting[name] = nil
    }
    guard waiting.isEmpty else { return }
    link.invalidate()
    self.link = nil
  }

  private func write(_ name: String, _ at: CFTimeInterval) {
    let epoch = Date().timeIntervalSince1970 - CACurrentMediaTime() + at
    let line = Data("{\"name\":\"\(name)\",\"ms\":\(epoch * 1000),\"pid\":\(getpid())}\n".utf8)
    writer.async { [file] in
      if !FileManager.default.fileExists(atPath: file.path) {
        FileManager.default.createFile(atPath: file.path, contents: nil)
      }
      guard let handle = try? FileHandle(forWritingTo: file) else { return }
      _ = try? handle.seekToEnd()
      try? handle.write(contentsOf: line)
      try? handle.close()
    }
  }
}
