import ExpoModulesCore

/// Expo's own list also names every installed font, on the main thread while JavaScript waits.
final class LaunchConstants: NSObject, EXConstantsInterface {
  func constants() -> [AnyHashable: Any] {
    [
      "sessionId": UUID().uuidString,
      "executionEnvironment": "bare",
      "isHeadless": false,
      "platform": ["ios": ["buildNumber": Bundle.main.infoDictionary?["CFBundleVersion"] ?? ""]],
      "manifest": manifest() ?? [:],
    ]
  }

  private func manifest() -> Any? {
    guard let bundle = Bundle.main.url(forResource: "EXConstants", withExtension: "bundle"),
      let config = try? Data(contentsOf: bundle.appendingPathComponent("app.config"))
    else { return nil }
    return try? JSONSerialization.jsonObject(with: config)
  }
}
