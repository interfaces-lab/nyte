import Foundation

enum TailnetHostname {
  static var current: String {
    var system = utsname()
    uname(&system)
    let machine = withUnsafeBytes(of: &system.machine) { bytes in
      String(decoding: bytes.prefix { $0 != 0 }, as: UTF8.self)
    }
    let model = ProcessInfo.processInfo.environment["SIMULATOR_MODEL_IDENTIFIER"] ?? machine

    return model.hasPrefix("iPad") ? "nyte-ipad" : "nyte-iphone"
  }
}
