package dev.nullsect0r.lapboard.core

import java.io.BufferedReader
import java.io.Reader
import java.io.Writer
import java.time.Instant
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.roundToLong

// File formats: TrackAddict's RaceRender CSV (read and write), GPX / KML / VBO export and
// TrackAddict-style session file names.

private const val MPS_TO_MPH = 1 / 0.44704
private const val M_TO_FT = 3.28084

/** TrackAddict's 21 phone-only columns, in its order. */
internal val RACERENDER_COLUMNS = listOf(
    "Time", "UTC Time", "Lap", "Sector", "Predicted Lap Time", "Predicted vs Best Lap",
    "GPS_Update", "GPS_Delay", "Latitude", "Longitude", "Altitude (m)", "Altitude (ft)",
    "Speed (MPH)", "Heading", "Accuracy (m)", "Accel X", "Accel Y", "Accel Z",
    "Brake (calculated)", "Barometric Pressure (PSI)", "Pressure Altitude (ft)",
)

/** Lapboard's own columns, after TrackAddict's (docs/spec/recording-screen.md): fused attitude. */
internal val LAPBOARD_COLUMNS = listOf("Roll (deg)", "Pitch (deg)")

/** Every column a Lapboard CSV has, in order. */
internal val CSV_COLUMNS = RACERENDER_COLUMNS + LAPBOARD_COLUMNS

private fun f(fmt: String, vararg args: Any?): String = String.format(Locale.ROOT, fmt, *args)

// ---------------------------------------------------------------- RaceRender CSV writer

/**
 * Writes TrackAddict's RaceRender CSV: comment header (app, timing points, GPS), the quoted column
 * line, then one row per [row] call with TrackAddict's number formats. Rows without a fix repeat
 * the last fix (as TrackAddict's in-between rows do); rows before the first fix are dropped,
 * because readers treat the first data row as a GPS fix.
 */
internal class RaceRenderCsvWriter(private val out: Writer, header: CsvHeader) : CsvWriter {
    private var last: Fix? = null
    private var closed = false

    init {
        out.write("# RaceRender Data: Lapboard ${header.appVersion} on Android ${header.androidVersion} [${header.device}] (Mode: 0)\n")
        header.mode?.let { out.write("$MODE_PREFIX $it\n") }
        header.definition?.let { d ->
            if (d.mode == TrackMode.SEGMENT && d.start != null) out.write("# Start Point: ${point(d.start)}\n")
            out.write("# End Point: ${point(d.finish)}\n")
            d.splits.forEachIndexed { i, p -> out.write("# Split Point ${i + 1}: ${point(p)}\n") }
        }
        out.write("# GPS: Android; Mode: Android\n")
        out.write(CSV_COLUMNS.joinToString(",") { "\"$it\"" } + "\n")
    }

    private fun point(p: TimingPoint) = f("%.6f, %.6f  @ %.2f deg", p.lat, p.lon, p.headingDeg ?: -1.0)

    override fun row(r: CsvRow) {
        check(!closed) { "writer is closed" }
        val fix = r.fix ?: last ?: return
        last = fix
        val alt = fix.altM ?: 0.0
        val (ax, ay, az) = r.accelG ?: Triple(0f, 0f, 0f)
        val cols = listOf(
            f("%.3f", r.timeS),
            f("%.3f", r.utcS),
            r.lap.toString(),
            r.sector.toString(),
            r.predictedS?.let { f("%.3f", it) } ?: "0",
            r.predictedVsBestS?.let { f("%.3f", it) } ?: "0",
            if (r.gpsUpdate && r.fix != null) "1" else "0",
            "0.000",
            f("%.7f", fix.lat),
            f("%.7f", fix.lon),
            f("%.1f", alt),
            f("%.0f", alt * M_TO_FT),
            f("%.1f", fix.speedMps * MPS_TO_MPH),
            f("%.1f", fix.headingDeg ?: 0.0),
            f("%.1f", fix.accuracyM ?: 0.0),
            f("%.2f", ax), f("%.2f", ay), f("%.2f", az),
            if (r.brake) "1" else "0",
            f("%.3f", r.pressurePsi ?: 0f),
            f("%.0f", r.pressureAltFt ?: 0f),
            f("%.1f", r.rollDeg ?: 0.0),
            f("%.1f", r.pitchDeg ?: 0.0),
        )
        out.write(cols.joinToString(","))
        out.write("\n")
    }

    override fun flush() = out.flush()

    /** Writes TrackAddict's end marker and closes the underlying writer. */
    override fun close() {
        if (closed) return
        closed = true
        out.write("# Session End\n")
        out.close()
    }
}

internal fun newCsvWriter(out: Writer, header: CsvHeader): CsvWriter = RaceRenderCsvWriter(out, header)

// ---------------------------------------------------------------- RaceRender CSV reader

/** Splits a CSV line, honouring double quotes (TrackAddict only quotes the column names). */
private fun splitCsv(line: String): List<String> {
    val out = ArrayList<String>()
    val sb = StringBuilder()
    var quoted = false
    for (c in line) {
        when {
            c == '"' -> quoted = !quoted
            c == ',' && !quoted -> { out += sb.toString(); sb.setLength(0) }
            else -> sb.append(c)
        }
    }
    out += sb.toString()
    return out.map { it.trim() }
}

/**
 * GPS fixes of a RaceRender CSV (TrackAddict's or ours): rows with GPS_Update = 1 plus the first
 * row, repeated timestamps dropped. tNanos = CSV Time, so fix times line up with the video.
 */
internal fun readRaceRenderFixes(input: Reader): List<Fix> {
    val fixes = ArrayList<Fix>()
    var idx: Map<String, Int>? = null
    BufferedReader(input).useLines { lines ->
        for (line in lines) {
            if (line.isBlank() || line.startsWith("#")) continue
            val cells = splitCsv(line)
            if (idx == null) { // the column-name line
                idx = cells.withIndex().associate { it.value to it.index }
                continue
            }
            val ix = idx!!
            if (cells.size != ix.size) continue
            fun col(name: String): Double? = ix[name]?.let { cells[it].toDoubleOrNull() }
            val time = col("Time") ?: continue
            val gps = col("GPS_Update")
            if (fixes.isNotEmpty() && gps != null && gps != 1.0) continue
            val tNanos = (time * 1e9).roundToLong()
            if (fixes.isNotEmpty() && tNanos - fixes.last().tNanos <= 1_000L) continue
            val lat = col("Latitude") ?: continue
            val lon = col("Longitude") ?: continue
            val speed = col("Speed (MPH)")?.let { it * 0.44704 } ?: col("Speed (KPH)")?.let { it / 3.6 } ?: 0.0
            fixes += Fix(
                tNanos = tNanos,
                lat = lat,
                lon = lon,
                altM = col("Altitude (m)") ?: col("Altitude (ft)")?.let { it / M_TO_FT },
                speedMps = speed,
                headingDeg = col("Heading"),
                accuracyM = col("Accuracy (m)"),
                utcMillis = ((col("UTC Time") ?: 0.0) * 1000).roundToLong(),
            )
        }
    }
    return fixes
}

/**
 * Max / min of the "Roll (deg)" and "Pitch (deg)" columns (null when the file has neither, as
 * TrackAddict's and older Lapboard files don't). Rows of all zeros (before the level was
 * captured) count, which only matters if the whole drive was dead level.
 */
internal fun readRaceRenderAttitude(input: Reader): AttitudeSummary? {
    var idx: Map<String, Int>? = null
    var maxR: Double? = null; var minR: Double? = null; var maxP: Double? = null; var minP: Double? = null
    BufferedReader(input).useLines { lines ->
        for (line in lines) {
            if (line.isBlank() || line.startsWith("#")) continue
            val cells = splitCsv(line)
            if (idx == null) {
                idx = cells.withIndex().associate { it.value to it.index }
                if ("Roll (deg)" !in idx!! && "Pitch (deg)" !in idx!!) return null
                continue
            }
            val ix = idx!!
            if (cells.size != ix.size) continue
            ix["Roll (deg)"]?.let { cells[it].toDoubleOrNull() }?.let { r -> maxR = maxOf(maxR ?: r, r); minR = minOf(minR ?: r, r) }
            ix["Pitch (deg)"]?.let { cells[it].toDoubleOrNull() }?.let { p -> maxP = maxOf(maxP ?: p, p); minP = minOf(minP ?: p, p) }
        }
    }
    if (maxR == null && maxP == null) return null
    return AttitudeSummary(maxR, minR, maxP, minP)
}

internal const val MODE_PREFIX = "# Lapboard Mode:"
internal val CSV_MODES = setOf("circuit", "segment", "drag", "trail", "raw")

/**
 * The session's recording mode: the `# Lapboard Mode:` header line when present (and known),
 * else `circuit` when the header has timing points (TrackAddict's files, older Lapboard builds),
 * else `raw`.
 */
internal fun readRaceRenderMode(input: Reader): String {
    var points = false
    BufferedReader(input).useLines { lines ->
        for (line in lines) {
            if (!line.startsWith("#")) break
            if (line.startsWith(MODE_PREFIX)) {
                val m = line.substring(MODE_PREFIX.length).trim().lowercase(Locale.ROOT)
                if (m in CSV_MODES) return m
            }
            if (POINT_LINE.containsMatchIn(line)) points = true
        }
    }
    return if (points) "circuit" else "raw"
}

private val POINT_LINE =Regex("""#\s*(End Point|Start Point|Split Point (\d+)):\s*([-\d.]+),\s*([-\d.]+)(?:\s*@\s*([-\d.]+)\s*deg)?""")

/**
 * The timing points in a RaceRender CSV header as a definition (null without an End Point).
 * TrackAddict's headers carry no radius, so [radiusM] is used; a heading of -1 means none.
 */
internal fun readRaceRenderDefinition(input: Reader, radiusM: Double = 20.0): TrackDefinition? {
    var start: TimingPoint? = null
    var finish: TimingPoint? = null
    val splits = sortedMapOf<Int, TimingPoint>()
    BufferedReader(input).useLines { lines ->
        for (line in lines) {
            if (!line.startsWith("#")) break
            val m = POINT_LINE.find(line) ?: continue
            val heading = m.groupValues[5].toDoubleOrNull()?.takeIf { it >= 0 }
            val p = TimingPoint(m.groupValues[3].toDouble(), m.groupValues[4].toDouble(), radiusM, heading)
            when {
                m.groupValues[1] == "End Point" -> finish = p
                m.groupValues[1] == "Start Point" -> start = p
                else -> splits[m.groupValues[2].toInt()] = p
            }
        }
    }
    val fin = finish ?: return null
    return TrackDefinition(if (start != null) TrackMode.SEGMENT else TrackMode.CIRCUIT, start, fin, splits.values.toList())
}

// ---------------------------------------------------------------- exporters

private fun xml(s: String) = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    .replace("\"", "&quot;").replace("'", "&apos;")

private val ISO_MILLIS: DateTimeFormatter = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'").withZone(ZoneOffset.UTC)

private fun iso(utcMillis: Long) = ISO_MILLIS.format(Instant.ofEpochMilli(utcMillis))

/** GPX 1.1 track: one segment, elevation and UTC time per point. */
internal fun writeGpx(fixes: List<Fix>, name: String, out: Writer) {
    out.write("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n")
    out.write("<gpx version=\"1.1\" creator=\"Lapboard\" xmlns=\"http://www.topografix.com/GPX/1/1\">\n")
    out.write("  <metadata><name>${xml(name)}</name>")
    fixes.firstOrNull()?.let { out.write("<time>${iso(it.utcMillis)}</time>") }
    out.write("</metadata>\n")
    out.write("  <trk>\n    <name>${xml(name)}</name>\n    <trkseg>\n")
    for (fx in fixes) {
        out.write(f("      <trkpt lat=\"%.7f\" lon=\"%.7f\">", fx.lat, fx.lon))
        fx.altM?.let { out.write(f("<ele>%.1f</ele>", it)) }
        out.write("<time>${iso(fx.utcMillis)}</time></trkpt>\n")
    }
    out.write("    </trkseg>\n  </trk>\n</gpx>\n")
    out.flush()
}

/**
 * KML: a LineString placemark spanning the session (TimeSpan) for any viewer, plus a gx:Track
 * with a timestamp per point for viewers that play tracks back (Google Earth).
 */
internal fun writeKml(fixes: List<Fix>, name: String, out: Writer) {
    val n = xml(name)
    out.write("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n")
    out.write("<kml xmlns=\"http://www.opengis.net/kml/2.2\" xmlns:gx=\"http://www.google.com/kml/ext/2.2\">\n")
    out.write("<Document>\n  <name>$n</name>\n")
    out.write("  <Style id=\"lap\"><LineStyle><color>ffeed322</color><width>3</width></LineStyle></Style>\n")
    out.write("  <Placemark>\n    <name>$n</name>\n    <styleUrl>#lap</styleUrl>\n")
    if (fixes.isNotEmpty()) {
        out.write("    <TimeSpan><begin>${iso(fixes.first().utcMillis)}</begin><end>${iso(fixes.last().utcMillis)}</end></TimeSpan>\n")
    }
    out.write("    <LineString>\n      <tessellate>1</tessellate>\n      <altitudeMode>clampToGround</altitudeMode>\n      <coordinates>\n")
    for (fx in fixes) out.write(f("        %.7f,%.7f,%.1f\n", fx.lon, fx.lat, fx.altM ?: 0.0))
    out.write("      </coordinates>\n    </LineString>\n  </Placemark>\n")
    out.write("  <Placemark>\n    <name>$n (timed)</name>\n    <styleUrl>#lap</styleUrl>\n    <gx:Track>\n      <altitudeMode>clampToGround</altitudeMode>\n")
    for (fx in fixes) out.write("      <when>${iso(fx.utcMillis)}</when>\n")
    for (fx in fixes) out.write(f("      <gx:coord>%.7f %.7f %.1f</gx:coord>\n", fx.lon, fx.lat, fx.altM ?: 0.0))
    out.write("    </gx:Track>\n  </Placemark>\n</Document>\n</kml>\n")
    out.flush()
}

private val VBO_DATE: DateTimeFormatter = DateTimeFormatter.ofPattern("dd/MM/yyyy 'at' HH:mm:ss").withZone(ZoneOffset.UTC)
private val VBO_TIME: DateTimeFormatter = DateTimeFormatter.ofPattern("HHmmss").withZone(ZoneOffset.UTC)

/**
 * Racelogic VBO text file. Time is UTC HHMMSS.SS; latitude and longitude are in minutes, with
 * VBO's sign convention (north positive, **west positive**); velocity km/h; heading degrees;
 * height metres. Satellite counts aren't known from Android fixes, so there is no sats column.
 */
internal fun writeVbo(fixes: List<Fix>, out: Writer) {
    val first = fixes.firstOrNull()?.utcMillis ?: 0L
    out.write("File created on ${VBO_DATE.format(Instant.ofEpochMilli(first))} by Lapboard\r\n\r\n")
    out.write("[header]\r\ntime\r\nlatitude\r\nlongitude\r\nvelocity kmh\r\nheading\r\nheight\r\n\r\n")
    out.write("[comments]\r\nExported by Lapboard\r\n\r\n")
    out.write("[column names]\r\ntime lat long velocity heading height\r\n\r\n")
    out.write("[data]\r\n")
    for (fx in fixes) {
        val ms = fx.utcMillis
        val time = VBO_TIME.format(Instant.ofEpochMilli(ms)) + f(".%02d", Math.floorMod(ms, 1000L) / 10)
        out.write(
            f(
                "%s %+012.5f %+012.5f %07.3f %06.2f %+010.2f\r\n",
                time, fx.lat * 60.0, -fx.lon * 60.0, fx.speedMps * 3.6, fx.headingDeg ?: 0.0, fx.altM ?: 0.0,
            ),
        )
    }
    out.flush()
}

// ---------------------------------------------------------------- file names

private val NAME_TIME: DateTimeFormatter = DateTimeFormatter.ofPattern("yyyyMMdd-HHmmss")

/** TrackAddict's lap format in file names: minutes.seconds.millis, e.g. 13.28.937. */
internal fun fileLap(s: Double): String {
    val ms = (s * 1000).roundToLong()
    return f("%d.%02d.%03d", ms / 60_000, ms / 1000 % 60, ms % 1000)
}

/** "Log-YYYYMMDD-HHMMSS <Track> - <best lap>" like TrackAddict; "Lapboard" when there's no track. */
internal fun baseName(startUtcMillis: Long, zone: ZoneId, track: String?, bestLapS: Double?): String {
    val stamp = NAME_TIME.format(Instant.ofEpochMilli(startUtcMillis).atZone(zone))
    val name = track?.trim()?.takeIf { it.isNotEmpty() }?.replace(Regex("""[/\\:*?"<>|\u0000-\u001f]"""), "_") ?: "Lapboard"
    val lap = bestLapS?.let { " - ${fileLap(it)}" } ?: ""
    return "Log-$stamp $name$lap"
}
