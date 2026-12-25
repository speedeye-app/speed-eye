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
print("CarPlay scene and navigation entitlement configured; a matching Apple profile is still required.")
