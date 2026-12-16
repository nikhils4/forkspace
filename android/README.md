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

## Turn on notifications

Alerts while the app is closed go through Firebase Cloud Messaging. You need your own Firebase project
and your own relay. Without them the app works, and alerts show only while it's open.

1. console.firebase.google.com: make a project (or add Firebase to a Google Cloud one), add an Android
   app with your package name and download `google-services.json`.
2. Copy four ids from it into `android/firebase.properties` (git ignores it), then build:

```properties
appId=<client.client_info.mobilesdk_app_id>
apiKey=<client.api_key.current_key>
projectId=<project_info.project_id>
senderId=<project_info.project_number>
```

3. In Google Cloud, make a service account whose only role is **Firebase Cloud Messaging API Admin**,
   add a JSON key and give it to the relay. A new role can take a minute or two to work:

```sh
fly secrets set -a <your relay> FCM_SERVICE_ACCOUNT="$(cat <key>.json)"
```
