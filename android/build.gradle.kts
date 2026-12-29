plugins {
    id("com.android.application") version "8.11.1" apply false
    id("org.jetbrains.kotlin.android") version "2.2.0" apply false
    id("org.jetbrains.kotlin.plugin.compose") version "2.2.0" apply false
    id("org.jetbrains.kotlin.plugin.serialization") version "2.2.0" apply false
    id("com.google.gms.google-services") version "4.4.2" apply false
    id("com.google.firebase.crashlytics") version "3.0.8" apply false
}

// The Google Maps key the apps draw the map with: -PgoogleMapsKey=... or android/local.properties, never a file in git. It is restricted in Google Cloud to the
// two apps' package names and signing fingerprints and to the Maps SDK for Android, so it is safe inside the app. Empty means the map shows Google's "for development
// purposes only" message instead of tiles. Place search, addresses and routes use a separate key that lives on the server.
extra["googleMapsKey"] = (project.findProperty("googleMapsKey") as String?)
    ?: java.util.Properties().also { p -> file("local.properties").takeIf { it.exists() }?.inputStream()?.use { p.load(it) } }.getProperty("googleMapsKey", "")
