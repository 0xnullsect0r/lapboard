plugins {
    id("org.jetbrains.kotlin.jvm")
}

kotlin {
    jvmToolchain(21)
    compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) }
}

java {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
}

dependencies {
    // Blindspot's pure-Kotlin engine core (third_party/blindspot, composite build): Navigator, routes, cameras.
    api("dev.nullsect0r.blindspot:core:0.1.17")
    testImplementation(kotlin("test"))
    testImplementation("org.junit.jupiter:junit-jupiter:5.11.4")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

tasks.test {
    useJUnitPlatform()
    // Golden tests read the owner's private TrackAddict logs when present.
    systemProperty("trackaddict.dir", System.getProperty("user.home") + "/TrackAddict")
    // -PgoldenCsvOut=/path.csv: the golden test also writes the log back out with our CSV writer
    // (for checking the Python worker reads it).
    providers.gradleProperty("goldenCsvOut").orNull?.let { systemProperty("lapboard.goldenCsvOut", it) }
    // -Pfmp4Out=/path.mp4: the live muxer test writes its fragmented MP4 there (ffprobe / browser check).
    providers.gradleProperty("fmp4Out").orNull?.let { systemProperty("lapboard.fmp4Out", it) }
    testLogging { events("passed", "skipped", "failed"); showStandardStreams = true }
}
