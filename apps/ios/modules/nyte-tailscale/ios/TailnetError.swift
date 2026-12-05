import ExpoModulesCore

/// A failure the Go core, or the system on its behalf, reported in words.
final class TailnetError: GenericException<String>, @unchecked Sendable {
  override var reason: String {
    param
  }
}
