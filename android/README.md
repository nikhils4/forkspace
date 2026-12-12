# Forkspace for Android

Kotlin and Jetpack Compose. Same screens, copy and design as the iPhone app in `ios/`; every phone
change goes to both. PORTING.md maps the Swift files to the Kotlin ones.

## Run it

Open `android/` in Android Studio, or `./gradlew :app:installDebug` with a phone or emulator attached.
Debug flags: `adb shell am start -n com.nikhils4.forkspace/.MainActivity --es args "-demo -agent a1"`.

`./gradlew :app:installQa` installs the release build, shrunk the same way, with the debug flags on.
Check it against a test Mac before uploading.

## Release to Google Play

```sh
android/release.sh            # signed bundle, version from package.json
node android/upload.mjs       # to the internal testing track (or: alpha, beta, production)
```

One time, two keys, both kept outside the repo:

- `~/.android-keys/forkspace-upload.jks`, the upload key. Its password is in the macOS Keychain
  (account `forkspace-upload`, service `forkspace-android-upload-key`).
- `~/.android-keys/play-service-account.json`, a Google Cloud service account key. In Play Console,
  Users and permissions, invite the service account's email with release rights for Forkspace.

Release notes on Play come from this version's section of CHANGELOG.md.
