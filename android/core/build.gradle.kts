plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
}

android {
    namespace = "com.ninejaride.core"
    compileSdk = 36
    defaultConfig {
        minSdk = 26
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }
    testOptions { unitTests.isReturnDefaultValues = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures { compose = true; buildConfig = true }
}

// api(): the apps use these types directly, so they come through with the module.
dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2025.07.00")
    api(composeBom)
    api("androidx.compose.ui:ui")
    api("androidx.compose.ui:ui-graphics")
    api("androidx.compose.foundation:foundation")
    api("androidx.activity:activity-compose:1.10.1")
    api("androidx.core:core-ktx:1.16.0")
    api("androidx.lifecycle:lifecycle-viewmodel-compose:2.9.2")
    api("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")
    api("org.jetbrains.kotlinx:kotlinx-serialization-json:1.9.0")
    api("com.squareup.okhttp3:okhttp:4.12.0")
    // the map: Google Maps for Compose (the screens only talk to ui/components/MapPanel)
    api("com.google.maps.android:maps-compose:6.7.0")
    api("com.google.android.gms:play-services-maps:19.2.0")
    // push notifications; inert in an app built without google-services.json
    api(platform("com.google.firebase:firebase-bom:33.7.0"))
    api("com.google.firebase:firebase-messaging")
    // crash reports from the phones (Crashlytics); inert in an app built without google-services.json, and off in debug builds
    api("com.google.firebase:firebase-crashlytics")
    // DataStore comes in through Google's trip libraries. 1.2.0's native part (libdatastore_shared_counter.so) was built with an old NDK, which
    // Google Play flags as a crash risk on 16 KB memory-page phones; 1.4.0 is built with NDK r30. Every DataStore piece moves together.
    constraints {
        for (m in listOf("datastore", "datastore-core", "datastore-core-okio", "datastore-guava")) {
            api("androidx.datastore:$m:1.4.0-alpha01") { because("16 KB page size: Play wants the native library built with NDK r28 or newer") }
        }
    }
    // the document camera (ui/capture): one capture screen for the licence, the LASDRI card, the insurance, the face and the car
    val camerax = "1.4.2"
    implementation("androidx.camera:camera-core:$camerax")
    implementation("androidx.camera:camera-camera2:$camerax")
    implementation("androidx.camera:camera-lifecycle:$camerax")
    implementation("androidx.camera:camera-view:$camerax")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.10.2")
    androidTestImplementation(composeBom)
    androidTestImplementation("androidx.compose.ui:ui-test-junit4")
    androidTestImplementation("androidx.test.ext:junit:1.2.1")
    androidTestImplementation("androidx.test:runner:1.6.2")
    androidTestImplementation("androidx.test:rules:1.6.1")
    androidTestImplementation("androidx.test:core:1.6.1")
    androidTestImplementation("androidx.test.uiautomator:uiautomator:2.3.0")
    debugImplementation("androidx.compose.ui:ui-test-manifest")
}
