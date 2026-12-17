import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
}

android {
    namespace = "com.nikhils4.forkspace"
    compileSdk { version = release(37) { minorApiLevel = 2 } }
    defaultConfig {
        applicationId = "com.nikhils4.forkspace"
        minSdk = 28
        targetSdk = 36
        // Play needs a rising number: the commit count. The name follows the Forkspace release.
        versionCode = providers.exec { commandLine("git", "rev-list", "--count", "HEAD") }.standardOutput.asText.get().trim().toInt()
        // Push: the Firebase app's public ids, from android/firebase.properties. Without it push stays off.
        val fbFile = rootProject.file("firebase.properties")
        val fb = Properties()
        if (fbFile.exists()) fbFile.reader().use { fb.load(it) }
        for (k in listOf("appId", "apiKey", "projectId", "senderId")) buildConfigField("String", "FIREBASE_${k.uppercase()}", "\"${fb.getProperty(k, "")}\"")
        versionName = Regex("\"version\":\\s*\"([^\"]+)\"").find(rootProject.file("../package.json").readText())?.groupValues?.get(1) ?: "0.0.0"
    }
    // The Play upload key lives outside the repo (~/.android-keys); release.sh passes its password in.
    val uploadKey = file(System.getenv("FORKSPACE_UPLOAD_KEY") ?: "${System.getProperty("user.home")}/.android-keys/forkspace-upload.jks")
    signingConfigs {
        create("upload") {
            storeFile = uploadKey
            storePassword = System.getenv("FORKSPACE_UPLOAD_PASS")
            keyAlias = "upload"
            keyPassword = System.getenv("FORKSPACE_UPLOAD_PASS")
        }
    }
    buildTypes {
        release {
            if (System.getenv("FORKSPACE_UPLOAD_PASS") != null) signingConfig = signingConfigs.getByName("upload")
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
        // The release build, shrunk the same way, with the test hooks on and the debug key.
        // Check it against a test server before every Play upload: ./gradlew :app:installQa
        create("qa") {
            initWith(getByName("release"))
            isDebuggable = true
            signingConfig = signingConfigs.getByName("debug")
            matchingFallbacks += "release"
        }
    }
    buildFeatures { compose = true; buildConfig = true }
}

dependencies {
    val bom = platform("androidx.compose:compose-bom:2026.12.00")
    implementation(bom)
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("androidx.compose.ui:ui-tooling-preview")
    debugImplementation("androidx.compose.ui:ui-tooling")
    implementation("androidx.activity:activity-compose:1.13.0")
    implementation("androidx.core:core-ktx:1.19.1")
    implementation("androidx.webkit:webkit:1.15.0")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.11.1")
    implementation("androidx.lifecycle:lifecycle-process:2.11.1")
    implementation("androidx.navigation:navigation-compose:2.10.2")
    implementation("androidx.biometric:biometric:1.4.0")
    implementation("androidx.camera:camera-camera2:1.7.0")
    implementation("androidx.camera:camera-lifecycle:1.7.0")
    implementation("androidx.camera:camera-view:1.7.0")
    implementation("com.google.mlkit:barcode-scanning:17.3.0")
    implementation("com.google.crypto.tink:tink-android:1.24.0")
    implementation("com.squareup.okhttp3:okhttp:5.5.1")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.13.0")
    implementation(platform("com.google.firebase:firebase-bom:35.3.0"))
    implementation("com.google.firebase:firebase-messaging")
}
