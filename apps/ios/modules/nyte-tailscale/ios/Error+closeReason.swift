import Foundation

extension Error {
  /// Why a socket ended abnormally, as `"<domain> <code>: <description>"`, followed in parentheses
  /// by the same for the underlying error when there is one, such as
  /// `NSURLErrorDomain -1200: An SSL error has occurred… (kCFErrorDomainCFNetwork -9806: …)`.
  var closeReason: String {
    let error = self as NSError
    let own = "\(error.domain) \(error.code): \(error.localizedDescription)"

    guard let underlying = error.userInfo[NSUnderlyingErrorKey] as? NSError else {
      return own
    }

    return "\(own) (\(underlying.domain) \(underlying.code): \(underlying.localizedDescription))"
  }
}
