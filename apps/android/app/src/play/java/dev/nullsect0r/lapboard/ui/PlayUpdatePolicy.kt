package dev.nullsect0r.lapboard.ui

import com.google.android.play.core.install.model.UpdateAvailability

/** When the Play build prompts for an update (docs/spec/play.md). Pure, so it unit-tests. */
object PlayUpdatePolicy {
    enum class Action {
        /** Nothing to show. */
        NONE,

        /** Our "Update available" dialog (Update → Play's update screen, Later → not again this run). */
        PROMPT,

        /** An immediate update was interrupted (app left mid-update): Play wants it resumed. */
        RESUME,
    }

    /**
     * [availability] is Play's `UpdateAvailability`; [visible] is false on the recording screen,
     * where nothing is ever shown; [dismissed] = "Later" was tapped in this app run.
     */
    fun decide(availability: Int, visible: Boolean, dismissed: Boolean): Action = when {
        !visible -> Action.NONE
        availability == UpdateAvailability.DEVELOPER_TRIGGERED_UPDATE_IN_PROGRESS -> Action.RESUME
        availability == UpdateAvailability.UPDATE_AVAILABLE && !dismissed -> Action.PROMPT
        else -> Action.NONE
    }

    /** "0.15.2" from a versionCode made by release.yml (X·10000 + Y·100 + Z); null when it isn't one. */
    fun versionLabel(code: Int): String? =
        if (code < 100) null else "${code / 10000}.${code / 100 % 100}.${code % 100}"
}
