import AuthenticationServices
import UIKit

final class TailnetSignIn: NSObject, ASWebAuthenticationPresentationContextProviding {
  enum Outcome: String {
    case signedIn
    case cancelled
  }

  /// A scheme the page never opens. The session needs one to be made.
  private static let callbackScheme = "nyte-tailscale-signin"

  private var session: ASWebAuthenticationSession?
  private var finish: ((Outcome) -> Void)?

  var isPresenting: Bool {
    session != nil
  }

  func present(_ page: URL, finish: @escaping (Outcome) -> Void) {
    let session = ASWebAuthenticationSession(url: page, callback: .customScheme(Self.callbackScheme)) {
      [weak self] _, _ in
      DispatchQueue.main.async { self?.settle(.cancelled) }
    }
    session.presentationContextProvider = self
    session.prefersEphemeralWebBrowserSession = false
    self.session = session
    self.finish = finish

    if !session.start() {
      settle(.cancelled)
    }
  }

  func complete() {
    settle(.signedIn)
  }

  func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    guard let scene = scenes.first(where: { $0.activationState == .foregroundActive }) ?? scenes.first else {
      preconditionFailure("Tailscale sign-in opens only while the app has a window scene.")
    }

    return scene.keyWindow ?? UIWindow(windowScene: scene)
  }

  private func settle(_ outcome: Outcome) {
    guard let finish else {
      return
    }
    let session = self.session
    self.finish = nil
    self.session = nil
    session?.cancel()
    finish(outcome)
  }
}
