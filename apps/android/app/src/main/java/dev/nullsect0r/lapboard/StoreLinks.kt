package dev.nullsect0r.lapboard

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri

/**
 * Web pages and store links the app opens (docs/spec/play.md). Strings only, so they unit-test
 * without Android; [open] does the launching.
 */
object StoreLinks {
    const val PACKAGE = "dev.nullsect0r.lapboard"

    /** Google Play listing: the Play Store app first, the website if it isn't installed. */
    fun playListing(pkg: String = PACKAGE): List<String> = listOf(
        "market://details?id=$pkg",
        "https://play.google.com/store/apps/details?id=$pkg",
    )

    /** Pages on the Lapboard server the phone is paired with (the public service by default). */
    fun account(server: String) = base(server) + "/account"
    fun deleteAccount(server: String) = base(server) + "/account#delete"
    fun privacy(server: String) = base(server) + "/privacy"
    fun terms(server: String) = base(server) + "/terms"

    private fun base(server: String) = server.trim().trimEnd('/').ifEmpty { BuildConfig.DEFAULT_SERVER }

    /** Opens the first of [uris] something on the phone can handle; false when none can. */
    fun open(ctx: Context, uris: List<String>): Boolean {
        for (u in uris) {
            try {
                ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(u)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                return true
            } catch (_: ActivityNotFoundException) {
                // try the next one
            }
        }
        return false
    }

    fun open(ctx: Context, uri: String) = open(ctx, listOf(uri))
}
