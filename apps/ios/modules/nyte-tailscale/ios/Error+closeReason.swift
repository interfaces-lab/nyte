import Foundation

extension Error {
  var closeReason: String {
    let error = self as NSError
    let own = "\(error.domain) \(error.code): \(error.localizedDescription)"

    guard let underlying = error.userInfo[NSUnderlyingErrorKey] as? NSError else {
      return own
    }

    return "\(own) (\(underlying.domain) \(underlying.code): \(underlying.localizedDescription))"
  }
}
