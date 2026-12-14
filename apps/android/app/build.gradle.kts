plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
    id("com.google.devtools.ksp")
}

// Set by CI from the release tag (v1.2.3 -> 1.2.3, code 10203).
val appVersion = System.getenv("LAPBOARD_VERSION") ?: "0.1.0"
val appVersionCode = (System.getenv("LAPBOARD_VERSION_CODE") ?: "1").toInt()
// The release key comes from the environment; without it the build is signed
// with the debug key (installs, but can't update a release-signed install).
val keystore = System.getenv("ANDROID_KEYSTORE_FILE")?.takeIf { it.isNotEmpty() }

android {
    namespace = "dev.nullsect0r.lapboard"
    compileSdk = 36
    // Strips the bundled native libraries' debug symbols (Blindspot's Valhalla is ~130 MB per ABI unstripped).
    ndkVersion = "28.2.13676358"

    defaultConfig {
        applicationId = "dev.nullsect0r.lapboard"
        minSdk = 29
        targetSdk = 36
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        versionCode = appVersionCode
        versionName = appVersion
        // Phones (arm64, older arm) and the x86_64 emulator; 32-bit x86 has no Android 10+ phones worth
        // Valhalla's ~20 MB library.
        ndk { abiFilters += setOf("arm64-v8a", "armeabi-v7a", "x86_64") }
        // The public service (docs/spec/accounts.md); Settings → About → Version ×7 reveals a custom server.
        buildConfigField("String", "DEFAULT_SERVER", "\"https://lapboard.nullsect0r.dev\"")
    }

    // Where the app is installed from (docs/spec/play.md). Both share the applicationId and the
    // release key, so a phone can move between them without reinstalling.
    //   github: the APK on GitHub releases, with the in-app self-updater (docs/spec/updates.md).
    //   play:   the Google Play bundle; no self-updater or install permission, Play updates it.
    flavorDimensions += "store"
    productFlavors {
        create("github") {
            dimension = "store"
            buildConfigField("String", "STORE", "\"github\"")
        }
        create("play") {
            dimension = "store"
            buildConfigField("String", "STORE", "\"play\"")
        }
    }

    buildFeatures {
        compose = true
        aidl = true
        buildConfig = true
    }

    testOptions {
        unitTests.isIncludeAndroidResources = true
        unitTests.isReturnDefaultValues = true
    }

    signingConfigs {
        if (keystore != null) {
            create("release") {
                storeFile = file(keystore)
                storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("ANDROID_KEY_ALIAS")
                keyPassword = System.getenv("ANDROID_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        getByName("release") {
            // R8: shrink, optimise and obfuscate (Play's "DEX optimisation" / "obfuscation" items).
            // The mapping (build/outputs/mapping/<variant>Release/mapping.txt) is attached to the
            // GitHub release and uploaded to Play by CI so stack traces can be retraced.
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            // Symbol tables of the bundled .so files (androidx graphics-path, ...) for Play's native
            // crash reports: build/outputs/native-debug-symbols/<variant>Release/native-debug-symbols.zip
            ndk { debugSymbolLevel = "SYMBOL_TABLE" }
            signingConfig = if (keystore != null) signingConfigs.getByName("release") else signingConfigs.getByName("debug")
        }
    }

    // GitHub releases: one APK per ABI next to the universal one (the self-updater keeps using the universal
    // Lapboard-<v>.apk); Play gets an AAB and splits by itself.
    splits {
        abi {
            isEnable = gradle.startParameter.taskNames.let { t -> t.any { it.contains("Github", true) && it.contains("Release", true) } && t.none { it.contains("bundle", true) } }
            reset()
            include("arm64-v8a", "armeabi-v7a", "x86_64")
            isUniversalApk = true
        }
    }

    packaging {
        // Valhalla and MapLibre map their files; keep native libs uncompressed and page-aligned.
        jniLibs.useLegacyPackaging = false
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

dependencies {
    implementation(project(":core"))
    // Blindspot's engine from the third_party/blindspot submodule (settings.gradle.kts): on-device routing,
    // region packs, camera alerts, offline search, and the Android Auto pieces.
    implementation("dev.nullsect0r.blindspot:navkit:0.1.17")
    implementation("dev.nullsect0r.blindspot:carkit:0.1.17")
    val bom = platform("androidx.compose:compose-bom:2025.12.00")
    implementation(bom)
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.material:material-icons-core")
    implementation("androidx.activity:activity-compose:1.12.4")
    implementation("androidx.core:core-ktx:1.17.0")
    // Not used directly: CameraX's camera-view and Play's app-update pull in appcompat/fragment 1.1.0
    // (2019), which Play Console flags as outdated. Pin current ones (see the constraints below).
    implementation("androidx.fragment:fragment-ktx:1.8.9")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.9.4")
    implementation("androidx.work:work-runtime-ktx:2.10.5")
    val camerax = "1.4.2"
    implementation("androidx.camera:camera-core:$camerax")
    implementation("androidx.camera:camera-camera2:$camerax")
    implementation("androidx.camera:camera-lifecycle:$camerax")
    implementation("androidx.camera:camera-video:$camerax")
    implementation("androidx.camera:camera-view:$camerax")
    implementation("androidx.lifecycle:lifecycle-service:2.9.4")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("dev.rikka.shizuku:api:13.1.5")
    implementation("dev.rikka.shizuku:provider:13.1.5")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")

    // Screens, data and upload (ui/, data/)
    implementation("androidx.compose.material:material-icons-extended")
    implementation("androidx.navigation:navigation-compose:2.9.5")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.9.4")
    val room = "2.8.4"
    implementation("androidx.room:room-runtime:$room")
    implementation("androidx.room:room-ktx:$room")
    ksp("androidx.room:room-compiler:$room")
    val media3 = "1.8.0"
    implementation("androidx.media3:media3-exoplayer:$media3")
    implementation("androidx.media3:media3-ui:$media3")
    implementation("org.osmdroid:osmdroid-android:6.1.20")
    // Navigate mode's street map (docs/spec/navigate.md): MapLibre Native (BSD-2), OSM vector tiles
    implementation("org.maplibre.gl:android-sdk:13.8.0")
    // QR codes on share links (the encoder only; pure Java)
    implementation("com.google.zxing:core:3.5.3")
    // Play flavour only: Play's in-app update prompt (no self-updater there)
    "playImplementation"("com.google.android.play:app-update-ktx:2.1.0")

    // Old androidx libraries that only arrive transitively (camera-view, media3-ui, osmdroid,
    // play-services-basement): resolve them to current releases.
    constraints {
        implementation("androidx.fragment:fragment:1.8.9")
        implementation("androidx.recyclerview:recyclerview:1.4.0")
        implementation("androidx.drawerlayout:drawerlayout:1.2.0")
        implementation("androidx.customview:customview:1.2.0")
        implementation("androidx.loader:loader:1.1.0")
        implementation("androidx.documentfile:documentfile:1.1.0")
        implementation("androidx.localbroadcastmanager:localbroadcastmanager:1.1.0")
        implementation("androidx.exifinterface:exifinterface:1.4.1")
    }

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20250517")
    testImplementation("org.robolectric:robolectric:4.16")
    testImplementation("androidx.test:core-ktx:1.7.0")
    testImplementation("androidx.room:room-testing:$room")
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.10.2")
    testImplementation("androidx.compose.ui:ui-test-junit4")
    debugImplementation("androidx.compose.ui:ui-test-manifest")
    androidTestImplementation(bom)
    androidTestImplementation("androidx.test.ext:junit:1.3.0")
    androidTestImplementation("androidx.compose.ui:ui-test-junit4")
}
