import ExpoModulesCore

/// A failure the Go core, or the system on its behalf, reported in words. As an `NSError` it is
/// in the `NyteTailscale` domain and describes itself with those words.
final class TailnetError: GenericException<String>, LocalizedError, CustomNSError, @unchecked Sendable {
  static var errorDomain: String {
    "NyteTailscale"
  }

  override var reason: String {
    param
  }

  var errorDescription: String? {
    param
  }
}
