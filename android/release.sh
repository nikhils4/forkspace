#!/bin/zsh
# Builds the Play Store bundle, signed with the upload key. The password comes from the macOS Keychain.
#   android/release.sh            -> app/build/outputs/bundle/release/app-release.aab
# versionCode = number of commits, versionName = the Forkspace version in package.json.
set -e
cd "${0:A:h}"
export FORKSPACE_UPLOAD_PASS=$(security find-generic-password -a forkspace-upload -s forkspace-android-upload-key -w)
./gradlew :app:bundleRelease -q
echo "Built $(pwd)/app/build/outputs/bundle/release/app-release.aab"
