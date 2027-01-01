package dev.nullsect0r.lapboard.data

import org.json.JSONObject

/**
 * Tracks that ship with the app (assets/tracks/builtin.json), added to the phone's track list once
 * each: a name the owner deleted or renamed is not added again, and an existing track with the same
 * name is left alone. Seeded tracks are ordinary local tracks (dirty), so a paired phone pushes them
 * to the website on the next sync.
 */
object BuiltInTracks {
    const val ASSET = "tracks/builtin.json"

    /** [route]: the planned route JSON (Route.parse's shape) for the street map, or null. */
    data class Seed(val name: String, val definition: String, val route: String? = null)

    fun parse(json: String): List<Seed> {
        val arr = JSONObject(json).getJSONArray("tracks")
        return (0 until arr.length()).map { i ->
            val o = arr.getJSONObject(i)
            Seed(o.getString("name"), o.getJSONObject("definition").toString(), o.optJSONObject("route")?.toString())
        }
    }

    /** The built-in route for a track named [name] (the server's cached route wins when there is one). */
    fun routeFor(seeds: List<Seed>, name: String): String? = seeds.firstOrNull { it.name.equals(name, true) }?.route

    /** The seeds to add now, given the names already on the phone and the ones seeded before. */
    fun toAdd(seeds: List<Seed>, existing: Collection<String>, seededBefore: Set<String>): List<Seed> {
        val have = existing.map { it.lowercase() }.toSet()
        return seeds.filter { it.name !in seededBefore && it.name.lowercase() !in have }
    }
}
