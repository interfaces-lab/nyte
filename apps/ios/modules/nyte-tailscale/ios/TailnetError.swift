import ExpoModulesCore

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
