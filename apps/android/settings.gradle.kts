pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}
rootProject.name = "Lapboard"
include(":app", ":core")

// Blindspot's engine (PLAN-ANDROID-AUTO.md part 1, Blindspot docs/spec/library.md), built from source: the
// submodule third_party/blindspot is pinned to a Blindspot tag; its modules replace dev.nullsect0r.blindspot:*.
includeBuild("../../third_party/blindspot/apps/android") {
    dependencySubstitution {
        for (m in listOf("core", "engine-valhalla", "navkit", "carkit")) {
            substitute(module("dev.nullsect0r.blindspot:$m")).using(project(":$m"))
        }
    }
}
