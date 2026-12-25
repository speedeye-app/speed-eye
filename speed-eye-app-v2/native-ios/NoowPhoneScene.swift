import UIKit

// Only installed in generated legacy Capacitor phone apps without an existing scene.
class NoowPhoneSceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession,
               options connectionOptions: UIScene.ConnectionOptions) {
        guard let app = UIApplication.shared.delegate as? AppDelegate else { return }
        app.window = window
        self.scene(scene, openURLContexts: connectionOptions.urlContexts)
        for activity in connectionOptions.userActivities { self.scene(scene, continue: activity) }
    }

    func scene(_ scene: UIScene, openURLContexts contexts: Set<UIOpenURLContext>) {
        guard let app = UIApplication.shared.delegate as? AppDelegate else { return }
        for context in contexts {
            var options: [UIApplication.OpenURLOptionsKey: Any] = [.openInPlace: context.options.openInPlace]
            if let source = context.options.sourceApplication { options[.sourceApplication] = source }
            _ = app.application(UIApplication.shared, open: context.url, options: options)
        }
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        guard let app = UIApplication.shared.delegate as? AppDelegate else { return }
        _ = app.application(UIApplication.shared, continue: userActivity, restorationHandler: { _ in })
    }
}

