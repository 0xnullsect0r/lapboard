package dev.nullsect0r.lapboard.core

// Placeholders so :app compiles against the API while :core is built. The core builder replaces
// this file with timing.kt, analysis.kt, io.kt and geo.kt.

import java.io.Reader
import java.io.Writer
import java.time.ZoneId

internal fun newLiveTimer(definition: TrackDefinition, reference: ReferenceLapData?): Timer = TODO("core: LiveTimer")
internal fun analyzeSession(fixes: List<Fix>, definition: TrackDefinition?): SessionAnalysis = TODO("core: Analyzer")
internal fun buildReference(fixes: List<Fix>, startNanos: Long, endNanos: Long): ReferenceLapData = TODO("core: reference")
internal fun refTimeAt(ref: ReferenceLapData, distanceM: Double): Double = TODO("core: reference")
internal fun newCsvWriter(out: Writer, header: CsvHeader): CsvWriter = TODO("core: csv writer")
internal fun readRaceRenderFixes(input: Reader): List<Fix> = TODO("core: csv reader")
internal fun writeGpx(fixes: List<Fix>, name: String, out: Writer): Unit = TODO("core: gpx")
internal fun writeKml(fixes: List<Fix>, name: String, out: Writer): Unit = TODO("core: kml")
internal fun writeVbo(fixes: List<Fix>, out: Writer): Unit = TODO("core: vbo")
internal fun baseName(startUtcMillis: Long, zone: ZoneId, track: String?, bestLapS: Double?): String = TODO("core: names")
internal fun haversine(lat1: Double, lon1: Double, lat2: Double, lon2: Double): Double = TODO("core: geo")
