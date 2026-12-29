plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

// Firebase (push notifications and crash reports) switches on once google-services.json from the Firebase console is in this folder.
// Crashlytics' plugin uploads the release build's mapping file, so a crash report names the real classes and lines after shrinking.
if (file("google-services.json").exists()) {
    apply(plugin = "com.google.gms.google-services")
    apply(plugin = "com.google.firebase.crashlytics")
}

android {
    namespace = "com.ninejaride.rider"
    compileSdk = 36

    defaultConfig {
        // the Google Maps key (see android/build.gradle.kts); the manifest hands it to the map
        manifestPlaceholders["googleMapsKey"] = rootProject.extra["googleMapsKey"] as String
        applicationId = "com.naijaridepro.rider"
        minSdk = 26
        targetSdk = 36
        // Every release uploaded to a store needs a higher versionCode than the one before it: give it with -PversionCode=N (and -PversionName=x.y.z).
        // Without it the code is the minutes since 1 Jan 2025, so each build is newer than the last and installs over the old app (it keeps the sign-in) instead of being refused.
        versionCode = (project.findProperty("versionCode") as String?)?.toIntOrNull() ?: ((System.currentTimeMillis() - 1735689600000L) / 60000L).toInt()
        versionName = (project.findProperty("versionName") as String?) ?: "0.1.0"

        // The rider app talks to the real backend by default (the booking flow needs live prices and drivers).
        // Phone on USB:  adb reverse tcp:3000 tcp:3000  then use http://localhost:3000.  Emulator: http://10.0.2.2:3000.
        val apiBase = (project.findProperty("apiBase") as String?) ?: "http://localhost:3000"
        buildConfigField("String", "API_BASE_URL", "\"$apiBase\"")

        // Google Fleet Engine (the Consumer SDK follows the trip there). Off unless asked for: -PfleetEngine=true. The provider id is the Google Cloud project id.
        val fleetEngine = (project.findProperty("fleetEngine") as String?) ?: "false"
        val fleetProvider = (project.findProperty("fleetProviderId") as String?) ?: "jaride-mobility"
        buildConfigField("boolean", "FLEET_ENGINE", fleetEngine)
        buildConfigField("String", "FLEET_PROVIDER_ID", "\"$fleetProvider\"")
    }

    // A release build is signed with the company's own key when it is given (the environment, or -P properties; never a file in the repository).
    // Without one it is left unsigned, so a debug key can never end up on a build that goes out by mistake.
    val keystorePath = System.getenv("RELEASE_KEYSTORE") ?: (project.findProperty("releaseKeystore") as String?)
    signingConfigs {
        if (keystorePath != null) {
            create("release") {
                storeFile = file(keystorePath)
                storePassword = System.getenv("RELEASE_KEYSTORE_PASSWORD") ?: (project.findProperty("releaseKeystorePassword") as String?)
                keyAlias = System.getenv("RELEASE_KEY_ALIAS") ?: (project.findProperty("releaseKeyAlias") as String?)
                keyPassword = System.getenv("RELEASE_KEY_PASSWORD") ?: (project.findProperty("releaseKeyPassword") as String?)
            }
        }
    }

    buildTypes {
        // crash reports come only from store builds; a debug build on a desk or an emulator sends nothing
        debug { manifestPlaceholders["crashlyticsEnabled"] = "false" }
        release {
            manifestPlaceholders["crashlyticsEnabled"] = "true"
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            if (keystorePath != null) signingConfig = signingConfigs.getByName("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }

    buildFeatures {
        compose = true
        buildConfig = true
    }
}

dependencies {
    implementation(project(":core"))
    // Google Fleet Engine: the Consumer SDK follows the rider's trip (the car's position and the time left)
    implementation("com.google.android.libraries.mapsplatform.transportation:transportation-consumer:4.1.0")
}

// A release build must not point at the emulator, this computer, or a plain-HTTP address: the app could not reach the server, or would send sign-in
// tokens in the clear. Debug builds are not affected.
tasks.matching { it.name == "assembleRelease" || it.name == "bundleRelease" }.configureEach {
    doFirst {
        val base = (project.findProperty("apiBase") as String?) ?: "http://localhost:3000"
        check(base.startsWith("https://")) { "A release build needs -PapiBase=https://your-api-address (it was '$base')." }
    }
}
