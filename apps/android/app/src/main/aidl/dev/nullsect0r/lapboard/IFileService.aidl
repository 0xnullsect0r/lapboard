package dev.nullsect0r.lapboard;

// Runs inside Shizuku's shell-uid process, which may read TrackAddict's
// folder under Android/data (the app itself can't since Android 11).
interface IFileService {
    void destroy() = 16777114;
    // JSON array of {"name": ..., "size": ..., "mtime": ...} for regular files in dir.
    String list(String dir) = 1;
    ParcelFileDescriptor open(String path) = 2;
}
