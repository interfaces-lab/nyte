import Foundation

/// One plain request to a host on the tailnet, for telling apart why a socket wouldn't open.
enum TailnetProbe {
  private static let answerWithin: TimeInterval = 10

  /// The HTTP status `url` answers a GET with, or nil when nothing answered.
  static func status(of url: URL) async -> Int? {
    guard let endpoint = try? TailnetCore.proxy() else {
      return nil
    }
    let session = URLSession(configuration: .tailnet(endpoint))
    defer { session.finishTasksAndInvalidate() }

    let request = URLRequest(url: url, timeoutInterval: answerWithin)
    let answer = try? await session.data(for: request)

    return (answer?.1 as? HTTPURLResponse)?.statusCode
  }
}
