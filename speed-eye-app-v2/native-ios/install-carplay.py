"""Merge navigation scene and entitlement; NEVER run before Apple's approval."""
import os
import plistlib
import sys
from pathlib import Path

if os.environ.get("NOOW_CARPLAY_ENABLED") != "1":
    raise SystemExit("CarPlay disabled; obtain Apple's entitlement before opting in.")
root = Path(sys.argv[1])
info = root / "Info.plist"
entitlements = Path(sys.argv[2])
with info.open("rb") as f:
    plist = plistlib.load(f)
manifest = plist.setdefault("UIApplicationSceneManifest", {})
roles = manifest.setdefault("UISceneConfigurations", {})
phone_role = "UIWindowSceneSessionRoleApplication"
car_role = "CPTemplateApplicationSceneSessionRoleApplication"
phone = {
    "UISceneConfigurationName": "NooW Phone",
    "UISceneClassName": "UIWindowScene",
    "UISceneDelegateClassName": "$(PRODUCT_MODULE_NAME).NoowPhoneSceneDelegate",
    "UISceneStoryboardFile": "Main",
}
car = {
    "UISceneConfigurationName": "NooW CarPlay",
    "UISceneClassName": "CPTemplateApplicationScene",
    "UISceneDelegateClassName": "$(PRODUCT_MODULE_NAME).NoowCarPlaySceneDelegate",
}
# Preserve existing phone scenes; refuse to silently overwrite other CarPlay delegates.
if roles.get(car_role) not in (None, [], [car]):
    raise SystemExit("Existing CarPlay scene differs; manually merge with that scene.")
if not roles.get(phone_role):
    delegate = (root / "AppDelegate.swift").read_text()
    if "configurationForConnecting" in delegate or "var window: UIWindow?" not in delegate:
        raise SystemExit("Existing custom AppDelegate; review phone-scene migration manually.")
    if not (root / "Base.lproj/Main.storyboard").is_file():
        raise SystemExit("Missing Main storyboard; review phone-scene migration manually.")
    roles[phone_role] = [phone]
roles[car_role] = [car]
manifest["UIApplicationSupportsMultipleScenes"] = True
# Xcode may use UIRequiresFullScreen for legacy iPad; this app targets iPhone only.
# Preserve existing orientation, permissions, display name and third-party capabilities.
data = plistlib.loads(entitlements.read_bytes()) if entitlements.is_file() else {}
data["com.apple.developer.carplay-maps"] = True
entitlements.parent.mkdir(parents=True, exist_ok=True)
entitlements.write_bytes(plistlib.dumps(data))
info.write_bytes(plistlib.dumps(plist))

# v277: Capacitor 8.5+ AppDelegate.configurationForConnecting returns the phone
# SceneDelegate for EVERY role. A CarPlay session then gets a UIWindowSceneDelegate
# instead of a CPTemplateApplicationSceneDelegate and iOS terminates the app on
# connect. Route the CarPlay role to NoowCarPlaySceneDelegate before that return.
import re
delegate_path = root / "AppDelegate.swift"
src = delegate_path.read_text()
MARK = "NooW v277 CarPlay scene routing"
if MARK not in src:
    hook = re.compile(r"func\s+application\s*\(\s*_\s+\w+\s*:\s*UIApplication\s*,\s*configurationForConnecting\s+(\w+)\s*:\s*UISceneSession\s*,\s*options(?:\s+\w+)?\s*:\s*UIScene\.ConnectionOptions\s*\)\s*->\s*UISceneConfiguration\s*\{")
    found = list(hook.finditer(src))
    if len(found) > 1:
        raise SystemExit("Several configurationForConnecting hooks; merge CarPlay routing manually.")
    if found:
        m = found[0]; session = m.group(1)
        inject = (
            "\n        // " + MARK + ": the car screen must get the CarPlay delegate, never the phone SceneDelegate.\n"
            "        if " + session + ".role == UISceneSession.Role.carTemplateApplication {\n"
            "            let car = UISceneConfiguration(name: \"NooW CarPlay\", sessionRole: " + session + ".role)\n"
            "            car.sceneClass = CPTemplateApplicationScene.self\n"
            "            car.delegateClass = NoowCarPlaySceneDelegate.self\n"
            "            return car\n"
            "        }"
        )
        src = src[:m.end()] + inject + src[m.end():]
        if not re.search(r"(?m)^import\s+CarPlay\b", src):
            src = re.sub(r"(?m)^import\s+UIKit\s*$", "import UIKit\nimport CarPlay", src, count=1)
            if "import CarPlay" not in src:
                src = "import CarPlay\n" + src
        delegate_path.write_text(src)
        print("CarPlay role routed to NoowCarPlaySceneDelegate in AppDelegate.configurationForConnecting")
    else:
        print("No configurationForConnecting hook: Info.plist CarPlay scene is used directly")
print("CarPlay scene and navigation entitlement configured; a matching Apple profile is still required.")
