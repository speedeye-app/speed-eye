#!/bin/bash
set -euo pipefail
if [ "${NOOW_CARPLAY_ENABLED:-0}" != "1" ]; then
  echo "CarPlay not enabled: normal iPhone build unchanged."
  exit 0
fi
ROOT="${1:?repository source root}"
APP="${2:?generated iOS App directory}"
PROJECT="$(dirname "$APP")/App.xcodeproj"
cp "$ROOT/native-ios/NoowCarPlay.swift" "$APP/"
# Keep other app capabilities. Generated Capacitor normally has no entitlements.
ENT=$(ruby - "$PROJECT" <<'RUBY'
require 'xcodeproj'
p = Xcodeproj::Project.open(ARGV[0])
t = p.targets.find { |target| target.name == 'App' } or abort('App target not found')
paths = t.build_configurations.map { |c| c.build_settings['CODE_SIGN_ENTITLEMENTS'] }.compact.reject(&:empty?).uniq
abort('Different app entitlement files by configuration: merge manually') if paths.length > 1
path = paths.first || 'App/NoowCarPlay.entitlements'
abort('Unsupported entitlements path: merge manually') unless path.match?(/\AApp\/[A-Za-z0-9_.-]+\.entitlements\z/)
puts path
RUBY
)
python3 "$ROOT/native-ios/install-carplay.py" "$APP" "$(dirname "$APP")/$ENT"
# Compile legacy phone migration only when the installer actually selected that delegate.
if python3 - "$APP/Info.plist" <<'PYSCENE'
import plistlib, sys
p=plistlib.load(open(sys.argv[1],"rb"))
phone=p["UIApplicationSceneManifest"]["UISceneConfigurations"]["UIWindowSceneSessionRoleApplication"]
sys.exit(0 if any("NoowPhoneSceneDelegate" in e.get("UISceneDelegateClassName","") for e in phone) else 1)
PYSCENE
then
  cp "$ROOT/native-ios/NoowPhoneScene.swift" "$APP/"
fi
ruby - "$PROJECT" "$ENT" "$APP" <<'RUBY' 
require 'xcodeproj'
project = Xcodeproj::Project.open(ARGV[0])
app = project.targets.find { |target| target.name == 'App' } or abort('App target not found')
group = project.main_group.children.find { |g| g.respond_to?(:path) && g.path == 'App' } or abort('App group not found')
files = ['NoowCarPlay.swift']
files << 'NoowPhoneScene.swift' if File.file?(File.join(ARGV[2], 'NoowPhoneScene.swift'))
files.each do |file|
  ref = group.files.find { |f| f.path == file } || group.new_reference(file)
  app.add_file_references([ref]) unless app.source_build_phase.files_references.include?(ref)
end
app.build_configurations.each { |c| c.build_settings['CODE_SIGN_ENTITLEMENTS'] = ARGV[1] }
project.save
RUBY
plutil -lint "$APP/Info.plist" "$(dirname "$APP")/$ENT"
echo "CarPlay target enabled; Apple must authorize com.apple.developer.carplay-maps for the main App ID."
