#!/bin/bash
# Apple-approved CarPlay builds use manual signing. Normal builds never run this.
set -euo pipefail
ROOT="${1:?source root}"
VERSION="${2:?unique build number}"
: "${TEAM_ID:?}" "${RUNNER_TEMP:?}" "${ASC_KEY_ID:?}" "${ASC_ISSUER_ID:?}"
: "${NOOW_CARPLAY_PROFILE_B64:?Add approved App Store profile as a CI secret}"
: "${NOOW_CARPLAY_CERT_P12_B64:?Add Apple Distribution .p12 as a CI secret}"
: "${NOOW_CARPLAY_CERT_PASSWORD:?Add P12 password as a CI secret}"
export NOOW_CARPLAY_PROFILE_B64 NOOW_CARPLAY_CERT_P12_B64 NOOW_CARPLAY_CERT_PASSWORD
TMP=$(mktemp -d)
chmod 700 "$TMP"
KEYCHAIN="$TMP/noow-carplay.keychain-db"
KEYPASS=$(openssl rand -hex 24)
# Preserve the runner's existing keychain list.
OLD_KEYCHAINS=()
while IFS= read -r line; do
  line=${line#*\"}; line=${line%\"*}; [ -n "$line" ] && OLD_KEYCHAINS+=("$line")
done < <(security list-keychains -d user)
cleanup() {
  security list-keychains -d user -s "${OLD_KEYCHAINS[@]}" >/dev/null 2>&1 || true
  security delete-keychain "$KEYCHAIN" >/dev/null 2>&1 || true
  rm -rf "$TMP"
}
trap cleanup EXIT
export TMP
python3 - <<'PY'
import os,base64,pathlib
root=pathlib.Path(os.environ['TMP'])
for var,name in [('NOOW_CARPLAY_PROFILE_B64','app.mobileprovision'),('NOOW_CARPLAY_CERT_P12_B64','distribution.p12'),('NOOW_CARPLAY_WIDGET_PROFILE_B64','widget.mobileprovision')]:
    raw=os.environ.get(var,'')
    if raw:
        f=root/name; f.write_bytes(base64.b64decode(''.join(raw.split()),validate=True)); f.chmod(0o600)
PY
security cms -D -i "$TMP/app.mobileprovision" > "$TMP/app.plist"
if [ -f "$TMP/widget.mobileprovision" ]; then
  security cms -D -i "$TMP/widget.mobileprovision" > "$TMP/widget.plist"
fi
# Prepare target-specific signing. Never pass the app's profile to Pods or widget targets.
ruby - ios/App/App.xcodeproj "$TMP" "$TEAM_ID" <<'RUBY'
require 'xcodeproj'
require 'xcodeproj/plist'
require 'fileutils'
require 'time'
project = Xcodeproj::Project.open(ARGV[0])
tmp, team = ARGV[1], ARGV[2]
profiles = {}
project.targets.each do |target|
  next unless target.name == 'App' || target.product_type == 'com.apple.product-type.app-extension'
  main = target.name == 'App'
  file = main ? 'app' : 'widget'
  path = File.join(tmp, "#{file}.plist")
  abort("Missing App Store profile for #{target.name}; existing plain-app fallback may be used") unless File.file?(path)
  data = Xcodeproj::Plist.read_from_path(path)
  ent = data.fetch('Entitlements')
  bundle = target.build_configurations.find { |c| c.name == 'Release' }.build_settings.fetch('PRODUCT_BUNDLE_IDENTIFIER')
  abort('Profile does not match app/team') unless data['TeamIdentifier'].include?(team) && ent['application-identifier'] == "#{team}.#{bundle}"
  abort('Use a valid App Store distribution profile') if ent['get-task-allow'] || data['ProvisionedDevices'] || data['ProvisionsAllDevices'] || Time.parse(data.fetch('ExpirationDate').to_s) <= Time.now
  abort('Apple navigation entitlement missing from profile') if main && ent['com.apple.developer.carplay-maps'] != true
  uuid = data.fetch('UUID')
  ['~/Library/MobileDevice/Provisioning Profiles','~/Library/Developer/Xcode/UserData/Provisioning Profiles'].each do |dir|
    dir = File.expand_path(dir); FileUtils.mkdir_p(dir)
    FileUtils.cp(File.join(tmp, "#{file}.mobileprovision"),File.join(dir,"#{uuid}.mobileprovision"))
  end
  target.build_configurations.each do |c|
    b=c.build_settings
    b['CODE_SIGN_STYLE']='Manual'
    b['DEVELOPMENT_TEAM']=team
    b['CODE_SIGN_IDENTITY']='Apple Distribution'
    b['PROVISIONING_PROFILE_SPECIFIER']=data.fetch('Name')
  end
  profiles[bundle]=data.fetch('Name')
end
abort('No App profile configured') if profiles.empty?
project.save
Xcodeproj::Plist.write_to_path({'method'=>'app-store-connect','destination'=>'upload','teamID'=>team,'signingStyle'=>'manual',
  'signingCertificate'=>'Apple Distribution','provisioningProfiles'=>profiles,'manageAppVersionAndBuildNumber'=>false},File.join(tmp,'export.plist'))
RUBY
security create-keychain -p "$KEYPASS" "$KEYCHAIN"
security set-keychain-settings -lut 3600 "$KEYCHAIN"
security unlock-keychain -p "$KEYPASS" "$KEYCHAIN"
security list-keychains -d user -s "$KEYCHAIN" "${OLD_KEYCHAINS[@]}"
security import "$TMP/distribution.p12" -k "$KEYCHAIN" -P "$NOOW_CARPLAY_CERT_PASSWORD" -T /usr/bin/codesign -T /usr/bin/security >/dev/null
security set-key-partition-list -S apple-tool:,apple: -s -k "$KEYPASS" "$KEYCHAIN" >/dev/null
rm -rf "$RUNNER_TEMP/App.xcarchive" "$RUNNER_TEMP/out"
(
  cd ios/App
  SRC=(-project App.xcodeproj)
  [ ! -d App.xcworkspace ] || SRC=(-workspace App.xcworkspace)
  xcodebuild "${SRC[@]}" -scheme App -configuration Release -destination 'generic/platform=iOS' \
    -archivePath "$RUNNER_TEMP/App.xcarchive" archive \
    MARKETING_VERSION=1.0 CURRENT_PROJECT_VERSION="$VERSION" TARGETED_DEVICE_FAMILY=1 2>&1 | tee "$RUNNER_TEMP/build.log"
)
APP="$RUNNER_TEMP/App.xcarchive/Products/Applications/App.app"
test -d "$APP"
codesign -d --entitlements :- "$APP" > "$TMP/signed.plist" 2>/dev/null
python3 - "$APP" "$TMP/signed.plist" <<'PY'
import sys,plistlib
from pathlib import Path
app=Path(sys.argv[1])
sig=plistlib.load(open(sys.argv[2],'rb'))
assert sig.get('com.apple.developer.carplay-maps') is True, 'CarPlay entitlement missing in signed app'
p=plistlib.load(open(app/'Info.plist','rb'))
assert 'NoowCarPlaySceneDelegate' in p['UIApplicationSceneManifest']['UISceneConfigurations']['CPTemplateApplicationSceneSessionRoleApplication'][0]['UISceneDelegateClassName']
assert (app/'public/data/fixed-europe.json').is_file()
for f in ('alarm.wav','alarm-fixed.wav','report-click.wav','speed-warning.wav'):
    assert (app/'public/assets'/f).is_file(),f
print('Signed CarPlay navigation entitlement, scene and required audio assets verified.')
PY
codesign --verify --strict "$APP"
xcodebuild -exportArchive -archivePath "$RUNNER_TEMP/App.xcarchive" \
  -exportOptionsPlist "$TMP/export.plist" -exportPath "$RUNNER_TEMP/out" \
  -authenticationKeyPath "$HOME/.appstoreconnect/private_keys/AuthKey_$ASC_KEY_ID.p8" \
  -authenticationKeyID "$ASC_KEY_ID" -authenticationKeyIssuerID "$ASC_ISSUER_ID" 2>&1 | tee "$RUNNER_TEMP/upload.log"
