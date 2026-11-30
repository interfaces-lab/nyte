import EnrichedMarkdown
import NyteKit
import SwiftUI
import UIKit

@main
struct NyteApp: App {
    @State private var hostManager = HostManager()
    @State private var settings = AppSettings()

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(hostManager)
                .environment(settings)
                .preferredColorScheme(settings.appearance.colorScheme)
        }
    }
}

private struct RootView: View {
    @Environment(HostManager.self) private var hostManager
    @Environment(AppSettings.self) private var settings
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        Group {
            if hostManager.activeHost != nil {
                SessionsView()
            } else {
                ConnectView()
            }
        }
        .markdownTheme(settings.markdownTheme == .nyteWarm ? NyteMarkdownTheme.build(for: colorScheme) : .default)
        .id(settings.markdownTheme)
        .onChange(of: scenePhase) { _, phase in
            if phase == .active {
                hostManager.reconnectDropped()
            }
        }
        .onOpenURL { url in
            guard let connection = try? AddressParser.parseQRCode(url.absoluteString) else { return }
            Task { try? await hostManager.connect(to: connection) }
        }
    }
}

extension View {
    func replacesNavigationBar() -> some View {
        toolbar(.hidden, for: .navigationBar)
            .background(SwipeBack())
    }
}

private struct SwipeBack: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> Controller {
        Controller()
    }

    func updateUIViewController(_ controller: Controller, context: Context) {}

    final class Controller: UIViewController, UIGestureRecognizerDelegate {
        override func viewDidAppear(_ animated: Bool) {
            super.viewDidAppear(animated)
            navigationController?.interactivePopGestureRecognizer?.delegate = self
            if #available(iOS 26, *) {
                navigationController?.interactiveContentPopGestureRecognizer?.delegate = self
            }
        }

        func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
            (navigationController?.viewControllers.count ?? 0) > 1
        }
    }
}
