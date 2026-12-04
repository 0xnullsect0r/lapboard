package dev.nullsect0r.lapboard.data

/** WorkManager's view of a session's upload job, reduced to what the chip needs. */
data class UploadJob(val state: JobState, val sent: Long = 0, val total: Long = 0, val error: String? = null, val wifiOnly: Boolean = false)

enum class JobState { QUEUED, RUNNING, BLOCKED, FAILED, SUCCEEDED, CANCELLED }

/** The upload state chip of a session row (android.md §5), honest about where it is. */
data class UploadChip(val label: String, val tone: Tone, val progress: Float? = null, val canUpload: Boolean, val canCancel: Boolean = false) {
    companion object {
        /**
         * @param hasCsv the session has a CSV on the phone (without one it can't be uploaded)
         * @param job the newest upload job for the session, if any
         * @param serverStatus / serverVideoStatus / serverCsvComplete / serverVideoComplete from /api/device/sessions
         * @param wantVideo the phone has a video and "Include video" is on
         */
        fun of(
            hasCsv: Boolean,
            job: UploadJob?,
            serverStatus: String?,
            serverVideoStatus: String?,
            serverCsvComplete: Boolean,
            serverVideoComplete: Boolean,
            wantVideo: Boolean,
            /** The server's text when it refused this session's video for space (507); the video isn't retried. */
            videoBlocked: String? = null,
            /** The server removed the raw video by retention: nothing left to send. */
            videoRemoved: Boolean = false,
        ): UploadChip {
            // a removed video is done; a refused one is reported below, not "partly uploaded"
            val needVideo = wantVideo && !videoRemoved && videoBlocked == null && !serverVideoComplete
            if (job?.state != JobState.RUNNING && job?.state != JobState.QUEUED && job?.state != JobState.BLOCKED &&
                videoBlocked != null && serverCsvComplete && serverStatus != null && serverStatus != "uploading"
            ) {
                return UploadChip("Video not uploaded: $videoBlocked", Tone.SLOW, canUpload = hasCsv)
            }
            when (job?.state) {
                JobState.RUNNING -> {
                    val pct = if (job.total > 0) (job.sent * 100 / job.total).toInt() else 0
                    return UploadChip("Uploading $pct %", Tone.ACCENT, if (job.total > 0) job.sent.toFloat() / job.total else 0f, canUpload = false, canCancel = true)
                }
                JobState.QUEUED, JobState.BLOCKED ->
                    return UploadChip(if (job.wifiOnly) "Waiting for Wi-Fi" else "Waiting for network", Tone.MUTED, canUpload = false, canCancel = true)
                JobState.FAILED -> if (!serverCsvComplete || needVideo) {
                    // Say why it stopped, even when the CSV is already on the server (a stalled video).
                    val why = job.error?.takeIf { it.isNotBlank() }?.let { ": $it" } ?: ""
                    return UploadChip((if (serverCsvComplete) "Upload stopped" else "Failed") + why, Tone.CRIT, canUpload = hasCsv)
                }
                else -> Unit
            }
            if (serverStatus == null) return UploadChip("On phone", Tone.MUTED, canUpload = hasCsv)
            if (serverStatus == "uploading" || !serverCsvComplete || (needVideo && serverVideoStatus != "ready")) {
                return UploadChip("Partly uploaded", Tone.SLOW, canUpload = hasCsv)
            }
            return when (serverVideoStatus) {
                "ready" -> UploadChip("Video ready", Tone.OK, canUpload = false)
                "rendering", "queued" -> UploadChip("Rendering on server", Tone.ACCENT, canUpload = false)
                "failed" -> UploadChip("Render failed on server", Tone.CRIT, canUpload = false)
                "needs_input" -> UploadChip("Uploaded · needs a choice on the website", Tone.SLOW, canUpload = false)
                else -> when (serverStatus) {
                    "analyzing", "queued" -> UploadChip("Analyzing on server", Tone.ACCENT, canUpload = false)
                    "failed" -> UploadChip("Failed on server", Tone.CRIT, canUpload = false)
                    else -> UploadChip("Uploaded", Tone.OK, canUpload = false)
                }
            }
        }
    }
}
