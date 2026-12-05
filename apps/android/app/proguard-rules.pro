# R8 rules for the release builds (both store flavours). Most libraries ship their own consumer
# rules (Room, WorkManager, OkHttp/okio, CameraX, Media3, coroutines, lifecycle, Play app-update);
# what's here is what R8 can't see on its own. Checked on an emulator: docs/spec/play.md.

# Readable stack traces after retracing with mapping.txt.
-keepattributes SourceFile,LineNumberTable,*Annotation*,Signature,InnerClasses,EnclosingMethod
-renamesourcefileattribute SourceFile

# Shizuku user service: Shizuku's server starts it in a separate (shell-user) process by class
# name (ShizukuBridge: ComponentName(..., FileService::class.java.name)) and calls its
# constructor reflectively; the binder interface must keep its AIDL transaction layout.
-keep class dev.nullsect0r.lapboard.FileService { <init>(...); *; }
-keep class dev.nullsect0r.lapboard.IFileService { *; }
-keep class dev.nullsect0r.lapboard.IFileService$* { *; }
-keep class rikka.shizuku.** { *; }
-keep class moe.shizuku.** { *; }
-keep interface moe.shizuku.** { *; }
-dontwarn rikka.**
-dontwarn moe.shizuku.**

# WorkManager instantiates workers by class name (stored in its database across app updates):
# keep the names too, not only the constructors its own rules keep, so a job queued by one
# release still runs after updating to the next.
-keep class * extends androidx.work.ListenableWorker {
    public <init>(android.content.Context, androidx.work.WorkerParameters);
}

# osmdroid: tile providers and archive readers it looks up reflectively; no consumer rules.
-keep class org.osmdroid.** { *; }
-dontwarn org.osmdroid.**

# zxing core is pure Java and reflection-free, but some optional classes reference java.awt.
-dontwarn com.google.zxing.**

# OkHttp optional platform integrations (Conscrypt, BouncyCastle, OpenJSSE) aren't bundled.
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**

# Enums read back by name from preferences / session JSON (valueOf) keep working under R8 since
# Enum.valueOf uses the literal names; keep the static helpers R8 might otherwise strip.
-keepclassmembers enum * {
    public static **[] values();
    public static ** valueOf(java.lang.String);
}
