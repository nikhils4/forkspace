#!/bin/zsh
# Archive the iPhone app and upload it to App Store Connect (TestFlight).
#
#   ios/upload.sh <API key id> <issuer id>
#
# Needs an App Store Connect API key (App Manager or Admin) at
# ~/.appstoreconnect/private_keys/AuthKey_<key id>.p8. No registered devices or local
# distribution certificate needed: Xcode signs for the App Store in the cloud.
set -euo pipefail
KEY=${1:?API key id}
ISSUER=${2:?issuer id}
HERE=${0:A:h}
OUT=$(mktemp -d)
AUTH=(-allowProvisioningUpdates -authenticationKeyPath ~/.appstoreconnect/private_keys/AuthKey_$KEY.p8 -authenticationKeyID $KEY -authenticationKeyIssuerID $ISSUER)

xcodebuild -project $HERE/Forkspace.xcodeproj -scheme Forkspace -configuration Release \
  -destination 'generic/platform=iOS' -archivePath $OUT/Forkspace.xcarchive CODE_SIGNING_ALLOWED=NO archive

# An unsigned archive carries no entitlements, and the export would drop push and the shared
# Keychain. Sign it ad hoc with them first; the export keeps them when it signs for real.
APP=$OUT/Forkspace.xcarchive/Products/Applications/Forkspace.app
TEAM=$(/usr/libexec/PlistBuddy -c 'Print :teamID' $HERE/ExportOptions.plist)
sed "s/\$(AppIdentifierPrefix)/$TEAM./g" $HERE/ForkspaceNotify.entitlements > $OUT/notify.ent
sed "s/\$(AppIdentifierPrefix)/$TEAM./g" $HERE/Forkspace.entitlements > $OUT/app.ent
codesign -f -s - --entitlements $OUT/notify.ent $APP/PlugIns/ForkspaceNotify.appex
codesign -f -s - --entitlements $OUT/app.ent $APP

xcodebuild -exportArchive -archivePath $OUT/Forkspace.xcarchive -exportPath $OUT/export \
  -exportOptionsPlist $HERE/ExportOptions.plist $AUTH
echo "Uploaded. It shows in TestFlight once Apple finishes processing (a few minutes)."
