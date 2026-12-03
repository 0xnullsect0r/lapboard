package dev.nullsect0r.lapboard.core

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import java.io.StringReader
import java.io.StringWriter
import java.time.ZoneId
import javax.xml.parsers.DocumentBuilderFactory
import org.xml.sax.InputSource

class IoTest {
    private val c = Circle()
    private val fixes = c.fixes(startDeg = -20.0, durationS = 300.0)
    private val def = TrackDefinition(TrackMode.CIRCUIT, null, c.point(0.0, headingDeg = 90.0), listOf(c.point(90.0), c.point(180.0)))
    private val header = CsvHeader("0.3.0", "17", "Test Phone", def)

    /** 20 Hz rows like the recorder: a GPS row on each fix, repeats in between. */
    private fun csv(): String {
        val sw = StringWriter()
        val t0 = fixes.first().tNanos
        Core.csvWriter(sw, header).use { w ->
            // a row before the first fix is dropped
            w.row(CsvRow(0.0, 0.0, 0, 0, null, null, false, null, null, false, null, null))
            for (fx in fixes) {
                for (k in 0 until 20) {
                    val t = (fx.tNanos - t0) / 1e9 + k * 0.05
                    w.row(
                        CsvRow(
                            t, fx.utcMillis / 1000.0 + k * 0.05, 1, 2, 125.5, -0.25, gpsUpdate = k == 0,
                            fix = if (k == 0) fx else null, accelG = Triple(0.1f, -0.02f, 0.98f), brake = k == 3,
                            pressurePsi = 14.5f, pressureAltFt = 280f,
                        ),
                    )
                }
            }
        }
        return sw.toString()
    }

    @Test
    fun `csv header and rows use TrackAddict's layout`() {
        val lines = csv().lines()
        assertEquals("# RaceRender Data: Lapboard 0.3.0 on Android 17 [Test Phone] (Mode: 0)", lines[0])
        assertTrue(lines[1].matches(Regex("""# End Point: 45\.\d{6}, -123\.\d{6}  @ 90\.00 deg""")), lines[1])
        assertTrue(lines[2].matches(Regex("""# Split Point 1: 45\.\d{6}, -122\.\d{6}  @ -1\.00 deg""")), lines[2])
        assertEquals("# GPS: Android; Mode: Android", lines[4])
        val cols = lines[5].split(",").map { it.trim('"') }
        assertEquals(RACERENDER_COLUMNS + listOf("Roll (deg)", "Pitch (deg)"), cols)
        assertEquals(23, cols.size)
        val first = lines[6].split(",")
        assertEquals(23, first.size)
        assertEquals("0.000", first[0])
        assertEquals("1", first[6])
        assertTrue(first[8].matches(Regex("""45\.\d{7}""")))
        assertEquals("55.9", first[12]) // 25 m/s in mph
        assertEquals("0", lines[7].split(",")[6])
        assertEquals("# Session End", lines.last { it.isNotEmpty() })
        assertEquals(6 + fixes.size * 20 + 1, lines.count { it.isNotEmpty() })
    }

    @Test
    fun `csv round trip`() {
        val text = csv()
        val back = Core.readFixes(StringReader(text))
        assertEquals(fixes.size, back.size)
        val t0 = fixes.first().tNanos
        fixes.zip(back).forEach { (a, b) ->
            assertEquals((a.tNanos - t0) / 1e9, b.tNanos / 1e9, 1e-3)
            assertEquals(a.lat, b.lat, 1e-7)
            assertEquals(a.lon, b.lon, 1e-7)
            assertEquals(a.speedMps, b.speedMps, 0.05)
            assertEquals(a.headingDeg!!, b.headingDeg!!, 0.06)
            assertEquals(a.altM!!, b.altM!!, 0.06)
            assertEquals(a.utcMillis, b.utcMillis)
        }
        val d = readRaceRenderDefinition(StringReader(text), radiusM = 20.0)!!
        assertEquals(TrackMode.CIRCUIT, d.mode)
        assertEquals(def.finish.lat, d.finish.lat, 1e-6)
        assertEquals(90.0, d.finish.headingDeg)
        assertEquals(2, d.splits.size)
        assertNull(d.splits[0].headingDeg)
        assertEquals(def.layoutKey(), d.layoutKey())
        // the round-tripped fixes time the same laps
        assertEquals(Core.analyze(fixes, def).bestLapS!!, Core.analyze(back, d).bestLapS!!, 0.01)
    }

    @Test
    fun `segment header round trip`() {
        val seg = TrackDefinition(TrackMode.SEGMENT, c.point(0.0), c.point(180.0), emptyList())
        val sw = StringWriter()
        Core.csvWriter(sw, header.copy(definition = seg)).close()
        assertEquals(seg.layoutKey(), readRaceRenderDefinition(StringReader(sw.toString()))!!.layoutKey())
        val none = StringWriter()
        Core.csvWriter(none, header.copy(definition = null)).close()
        assertNull(readRaceRenderDefinition(StringReader(none.toString())))
    }

    private fun parse(xml: String) = DocumentBuilderFactory.newInstance().apply { isNamespaceAware = true }
        .newDocumentBuilder().parse(InputSource(StringReader(xml)))

    @Test
    fun `gpx is well formed`() {
        val sw = StringWriter()
        Core.exportGpx(fixes, "Willamina <Loop> & co", sw)
        val doc = parse(sw.toString())
        val gpx = "http://www.topografix.com/GPX/1/1"
        assertEquals("1.1", doc.documentElement.getAttribute("version"))
        val pts = doc.getElementsByTagNameNS(gpx, "trkpt")
        assertEquals(fixes.size, pts.length)
        val p0 = pts.item(0) as org.w3c.dom.Element
        assertEquals(fixes[0].lat, p0.getAttribute("lat").toDouble(), 1e-7)
        assertEquals("2026-12-03T03:16:37.000Z", p0.getElementsByTagNameNS(gpx, "time").item(0).textContent)
        assertEquals("Willamina <Loop> & co", doc.getElementsByTagNameNS(gpx, "name").item(0).textContent)
    }

    @Test
    fun `kml is well formed`() {
        val sw = StringWriter()
        Core.exportKml(fixes, "Session", sw)
        val doc = parse(sw.toString())
        val kml = "http://www.opengis.net/kml/2.2"
        val coords = doc.getElementsByTagNameNS(kml, "coordinates").item(0).textContent.trim().split(Regex("\\s+"))
        assertEquals(fixes.size, coords.size)
        assertEquals(fixes[0].lon, coords[0].split(",")[0].toDouble(), 1e-7)
        assertEquals(fixes.size, doc.getElementsByTagNameNS(kml, "when").length)
        assertEquals(fixes.size, doc.getElementsByTagNameNS("http://www.google.com/kml/ext/2.2", "coord").length)
        assertEquals(1, doc.getElementsByTagNameNS(kml, "TimeSpan").length)
    }

    @Test
    fun `vbo sections and values`() {
        val sw = StringWriter()
        val fx = listOf(Fix(0, 45.1093, -123.432089, 54.4, 10.0, 357.2, 5.0, 1_796_267_797_250L))
        Core.exportVbo(fx, sw)
        val lines = sw.toString().split("\r\n")
        for (s in listOf("[header]", "[column names]", "[data]")) assertTrue(s in lines, s)
        assertEquals("time lat long velocity heading height", lines[lines.indexOf("[column names]") + 1])
        val row = lines[lines.indexOf("[data]") + 1].split(" ")
        assertEquals("031637.25", row[0]) // UTC
        assertEquals(45.1093 * 60, row[1].toDouble(), 1e-5)
        assertEquals(123.432089 * 60, row[2].toDouble(), 1e-5) // west is positive in VBO
        assertTrue(row[2].startsWith("+"))
        assertEquals(36.0, row[3].toDouble(), 1e-3)
        assertEquals(357.2, row[4].toDouble(), 1e-2)
        assertEquals(54.4, row[5].toDouble(), 1e-2)
    }

    @Test
    fun `file names match TrackAddict`() {
        val pt = ZoneId.of("America/Los_Angeles")
        val start = java.time.ZonedDateTime.of(2026, 12, 2, 19, 16, 36, 0, pt).toInstant().toEpochMilli()
        assertEquals("Log-20261202-191636 Willamina Loop - 13.28.937", Core.sessionBaseName(start, pt, "Willamina Loop", 808.937))
        assertEquals("Log-20261202-191636 Lapboard", Core.sessionBaseName(start, pt, null, null))
        assertEquals("Log-20261202-191636 Willamina Loop", Core.sessionBaseName(start, pt, "Willamina Loop", null))
        assertEquals("Log-20261202-191636 Lapboard - 1.05.000", Core.sessionBaseName(start, pt, " ", 64.9999))
        assertEquals("Log-20261203-031636 A_B - 14.07.287", Core.sessionBaseName(start, ZoneId.of("UTC"), "A/B", 847.287))
    }

    @Test
    fun `roll and pitch columns round trip, and older files have none`() {
        val sw = StringWriter()
        Core.csvWriter(sw, header).use { w ->
            fixes.take(5).forEachIndexed { i, fx ->
                w.row(CsvRow(i.toDouble(), 0.0, 0, 0, null, null, true, fx, null, false, null, null, rollDeg = if (i == 0) null else -12.34 + i * 5, pitchDeg = 2.0 * i))
            }
        }
        val text = sw.toString()
        val row = text.lines().first { it.startsWith("0.000,") }.split(",")
        assertEquals("0.0", row[21])
        assertEquals("0.0", row[22])
        val a = Core.readAttitude(StringReader(text))!!
        assertEquals(7.7, a.maxRollDeg!!, 1e-9)
        assertEquals(-7.3, a.minRollDeg!!, 1e-9)
        assertEquals(8.0, a.maxPitchDeg!!, 1e-9)
        assertEquals(0.0, a.minPitchDeg!!, 1e-9)
        // fixes still read the same with the two extra columns
        assertEquals(5, Core.readFixes(StringReader(text)).size)
        // a TrackAddict-layout file (21 columns) has no attitude
        val old = text.lines().joinToString("\n") { l -> if (l.startsWith("#")) l else l.split(",").take(21).joinToString(",") }
        assertNull(Core.readAttitude(StringReader(old)))
        assertEquals(5, Core.readFixes(StringReader(old)).size)
    }
}
