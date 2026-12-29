plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
}

// Firebase (push notifications and crash reports) switches on once google-services.json from the Firebase console is in this folder.
// Crashlytics' plugin uploads the release build's mapping file, so a crash report names the real classes and lines after shrinking.
if (file("google-services.json").exists()) {
    apply(plugin = "com.google.gms.google-services")
    apply(plugin = "com.google.firebase.crashlytics")
}

android {
    namespace = "com.ninejaride.driver"
    compileSdk = 36

    defaultConfig {
        // the Google Maps key (see android/build.gradle.kts); the manifest hands it to the map
        manifestPlaceholders["googleMapsKey"] = rootProject.extra["googleMapsKey"] as String
        applicationId = "com.naijaridepro.driver"
        minSdk = 26
        targetSdk = 36
        // Every release uploaded to a store needs a higher versionCode than the one before it: give it with -PversionCode=N (and -PversionName=x.y.z).
        // Without it the code is the minutes since 1 Jan 2025, so each build is newer than the last and installs over the old app (it keeps the sign-in) instead of being refused.
        versionCode = (project.findProperty("versionCode") as String?)?.toIntOrNull() ?: ((System.currentTimeMillis() - 1735689600000L) / 60000L).toInt()
        versionName = (project.findProperty("versionName") as String?) ?: "0.1.0"

        // Where the API lives. 10.0.2.2 is the host machine as seen from the Android emulator.
        // Demo mode (default): every screen runs on built-in sample data, no server needed.
        // Real server:  ./gradlew :driver:installDebug -PdemoMode=false -PapiBase=http://localhost:3000
        // (with a phone on USB, run `adb reverse tcp:3000 tcp:3000` first so "localhost" reaches your computer).
        val demoMode = (project.findProperty("demoMode") as String?) ?: "true"
        val apiBase = (project.findProperty("apiBase") as String?) ?: "http://10.0.2.2:3000"
        buildConfigField("String", "API_BASE_URL", "\"$apiBase\"")
        buildConfigField("boolean", "DEMO_MODE", demoMode)

        // Google Fleet Engine (the Driver SDK reports the car to Google). Off unless asked for: -PfleetEngine=true. The provider id is the Google Cloud project id.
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
        // the Navigation SDK asks for newer Java library classes than older Android versions have
        isCoreLibraryDesugaringEnabled = true
    }
    kotlinOptions { jvmTarget = "17" }

    buildFeatures {
        compose = true
        buildConfig = true
    }
}

// The Navigation SDK brings its own copy of the Maps SDK (same classes), so the separate Maps SDK that :core pulls in must not be in this app as well:
// maps-compose then draws on the Navigation SDK's maps. The rider app is not touched and keeps the plain Maps SDK.
configurations.all { exclude(group = "com.google.android.gms", module = "play-services-maps") }

dependencies {
    implementation(project(":core"))
    // Google Fleet Engine: the Driver SDK reports the vehicle's position and state; it runs on the Navigation SDK
    implementation("com.google.android.libraries.mapsplatform.transportation:transportation-driver:7.1.0")
    implementation("com.google.android.libraries.navigation:navigation:7.6.1")
    coreLibraryDesugaring("com.android.tools:desugar_jdk_libs_nio:2.0.3")
    testImplementation("junit:junit:4.13.2")
}

// A release build must never be the sample-data demo (the default for a plain build), nor point at the emulator or a plain-HTTP address: either the demo
// would be what goes out, or the app could not reach the server. Debug builds are not affected.
tasks.matching { it.name == "assembleRelease" || it.name == "bundleRelease" }.configureEach {
    doFirst {
        val demo = (project.findProperty("demoMode") as String?) ?: "true"
        val base = (project.findProperty("apiBase") as String?) ?: "http://10.0.2.2:3000"
        check(demo == "false") { "A release build needs -PdemoMode=false: without it the app is the sample-data demo." }
        check(base.startsWith("https://")) { "A release build needs -PapiBase=https://your-api-address (it was '$base')." }
    }
}
