import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
}

// Settings that aren't in git: the Firebase app (push), and the release signing key.
val local = Properties().apply {
    val f = rootProject.file("local.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}
fun setting(key: String, fallback: String = "") = (local.getProperty(key) ?: System.getenv(key.uppercase().replace('.', '_')) ?: fallback)
fun quoted(s: String) = "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"") + "\""

android {
    namespace = "com.kindavishal.kindahired"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.kindavishal.kindahired"
        minSdk = 26 // Android 8: the autofill service needs it
        targetSdk = 36
        versionCode = 2
        versionName = "0.1.1"
        buildConfigField("String", "HUB_URL", quoted(setting("kindahired.hubUrl", "https://app-kindahired.kindavishal.dev")))
        // Firebase Cloud Messaging, for push pings. Empty: the app checks for alerts while open and every 15 minutes.
        buildConfigField("String", "FIREBASE_APP_ID", quoted(setting("kindahired.firebase.appId")))
        buildConfigField("String", "FIREBASE_API_KEY", quoted(setting("kindahired.firebase.apiKey")))
        buildConfigField("String", "FIREBASE_PROJECT_ID", quoted(setting("kindahired.firebase.projectId")))
        buildConfigField("String", "FIREBASE_SENDER_ID", quoted(setting("kindahired.firebase.senderId")))
    }

    signingConfigs {
        create("release") {
            val store = setting("kindahired.signing.storeFile")
            if (store.isNotEmpty()) {
                storeFile = file(store)
                storePassword = setting("kindahired.signing.storePassword")
                keyAlias = setting("kindahired.signing.keyAlias")
                keyPassword = setting("kindahired.signing.keyPassword")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            if (setting("kindahired.signing.storeFile").isNotEmpty()) signingConfig = signingConfigs.getByName("release")
        }
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    testOptions {
        unitTests.isReturnDefaultValues = true
    }
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2024.12.01")
    implementation(composeBom)
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.foundation:foundation")
    debugImplementation("androidx.compose.ui:ui-tooling")

    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.navigation:navigation-compose:2.8.5")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.8.7")
    implementation("androidx.work:work-runtime-ktx:2.10.0")
    implementation("androidx.browser:browser:1.8.0")

    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.7.3")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")

    implementation(platform("com.google.firebase:firebase-bom:33.7.0"))
    implementation("com.google.firebase:firebase-messaging")

    testImplementation("junit:junit:4.13.2")
}
