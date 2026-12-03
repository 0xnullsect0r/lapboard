# UI UX Pro Max research (raw search output, 2026-12-02)

## sports performance analytics dashboard (product)
```
## UI Pro Max Search Results
**Domain:** product | **Query:** sports performance analytics dashboard
**Source:** products.csv | **Found:** 3 results

### Result 1
- **Product Type:** Analytics Dashboard
- **Keywords:** kpi, metric, funnel, conversion, cohort, retention, segment, attribution, ab-test, dashboard-data, business-intelligence
- **Primary Style Recommendation:** Data-Dense Dashboard + Heat Map & Heatmap Style
- **Secondary Styles:** Minimalism & Swiss Style , Dark Mode (OLED)
- **Landing Page Pattern:** N/A - Analytics focused
- **Dashboard Style (if applicable):** Drill-Down Analytics + Comparative
- **Color Palette Focus:** Cool→Hot gradients + neutral grey
- **rtl_level:** partial

### Result 2
- **Product Type:** Smart Home/IoT Dashboard
- **Keywords:** admin, analytics, dashboard, data, home, iot, panel, smart
- **Primary Style Recommendation:** Glassmorphism + Dark Mode (OLED)
- **Secondary Styles:** Minimalism & Swiss Style , AI-Native UI
- **Landing Page Pattern:** Interactive Product Demo
- **Dashboard Style (if applicable):** Real-Time Monitoring
- **Color Palette Focus:** Dark + Status indicator colors
- **rtl_level:** partial

### Result 3
- **Product Type:** Sports Team/Club
- **Keywords:** club, sports, team
- **Primary Style Recommendation:** Vibrant & Block-based + Motion-Driven
- **Secondary Styles:** Dark Mode (OLED) , 3D & Hyperrealism
- **Landing Page Pattern:** Hero-Centric Design + Feature-Rich
- **Dashboard Style (if applicable):** Performance Analytics
- **Color Palette Focus:** Team colors + Energetic accents
- **rtl_level:** partial

```
## data dense dark dashboard (style)
```
## UI Pro Max Search Results
**Domain:** style | **Query:** data dense dark dashboard
**Source:** styles.csv | **Found:** 1 results

### Result 1
- **Style ID:** data-dense-dashboard
- **Style Category:** Data-Dense Dashboard
- **Aliases:** Data-Dense
- **Status:** active
- **Parent Style ID:** 
- **Preferred Mode:** auto
- **Type:** BI/Analytics
- **Keywords:** Multiple charts/widgets, data tables, KPI cards, minimal padding, grid layout, space-efficient, maximum data visibility
- **Primary Colors:** Neutral primary (light grey/white #F5F5F5), data colors (blue/green/red), dark text #333333
- **Effects & Animation:** Hover tooltips, chart zoom on click, row highlighting on hover, smooth filter animations, data loading spinners
- **Best For:** Business intelligence dashboards, financial analytics, enterprise reporting, operational dashboards, data warehousing
- **Light Mode ✓:** supported
- **Dark Mode ✓:** supported
- **Performance:** cost:low|drivers:none
- **Accessibility:** risk:low|requires:contrast-text-4.5,keyboard,visible-focus,reduced-motion
- **Framework Compatibility:** recharts|chartjs|d3
- **Complexity:** Medium
- **AI Prompt Keywords:** Design a data-dense dashboard. Use: multiple chart widgets, KPI cards row, data tables with sorting, minimal padding (8-12px), efficient grid layout, filter sidebar, dense but readable typography, maximum information density.
- **CSS/Technical Keywords:** display: grid, grid-template-columns: repeat(12, 1fr), gap: 8px, padding: 12px, font-size: 12-14px, overflow: auto for tables, compact card design, sticky headers
- **Implementation Checklist:** ☐ Grid layout 12 columns, ☐ KPI cards responsive, ☐ Tables sortable, ☐ Filters functional, ☐ Loading states for data, ☐ Export functionality
- **Design System Variables:** --grid-gap: 8px, --card-padding: 12px, --font-size-small: 12px, --table-row-height: 36px, --sidebar-width: 240px, --header-height: 56px
- **rtl_level:** partial

```
## glanceable in-vehicle display large touch targets (ux)
```
## UI Pro Max Search Results
**Domain:** ux | **Query:** glanceable in-vehicle display large touch targets
**Source:** ux-guidelines.csv | **Found:** 3 results

### Result 1
- **Category:** Touch
- **Issue:** Touch Spacing
- **Platform:** Mobile
- **Description:** Adjacent touch targets need adequate spacing
- **Do:** Minimum 8px gap between touch targets
- **Don't:** Tightly packed clickable elements
- **Code Example Good:** gap-2 between buttons
- **Code Example Bad:** gap-0 or gap-1
- **Severity:** Medium

### Result 2
- **Category:** Responsive
- **Issue:** Touch Friendly
- **Platform:** Web
- **Description:** Mobile layouts need touch-sized targets
- **Do:** Increase touch targets on mobile
- **Don't:** Same tiny buttons on mobile
- **Code Example Good:** Larger buttons on mobile
- **Code Example Bad:** Desktop-sized targets on mobile
- **Severity:** High

### Result 3
- **Category:** Touch
- **Issue:** Touch Target Size
- **Platform:** Mobile
- **Description:** Touch target guidance depends on platform and web context
- **Do:** Use 44pt on iOS and 48dp on Android; for web use the separate WCAG Target Size rule
- **Don't:** Treat one unit or minimum as universal across platforms
- **Code Example Good:** iOS 44pt; Android 48dp; Web 24 CSS px plus WCAG exceptions
- **Code Example Bad:** w-6 h-6 buttons
- **Severity:** High

```
## map editor drag marker precise placement (ux)
```
## UI Pro Max Search Results
**Domain:** ux | **Query:** map editor drag marker precise placement
**Source:** ux-guidelines.csv | **Found:** 3 results

### Result 1
- **Category:** Maps
- **Issue:** Map Keyboard and Non-Drag Navigation
- **Platform:** Web
- **Description:** Map pan, zoom and feature selection must work without a mouse or a drag gesture (WCAG 2.1.1 Keyboard and 2.5.7 Dragging Movements)
- **Do:** Keep the map keyboard handler on (arrow keys pan, +/- zoom), make markers focusable with Enter opening details, show zoom buttons, and offer search or coordinate input to reach a place without dragging
- **Don't:** Disable map keyboard handling or make dragging the only way to pan, swipe a compare view or scrub a map time slider
- **Code Example Good:** new maplibregl.Map({container: 'map', style, keyboard: true}); map.addControl(new maplibregl.NavigationControl())
- **Code Example Bad:** new maplibregl.Map({container: 'map', style, keyboard: false})
- **Severity:** High

### Result 2
- **Category:** Forms
- **Issue:** Error Placement
- **Platform:** All
- **Description:** Each invalid field needs an inline error connected to that field
- **Do:** Show a specific error below the input and reference it with aria-describedby
- **Don't:** Show only a top-level error without identifying each invalid field
- **Code Example Good:** <input aria-describedby="email-error"><p id="email-error">Enter an email address</p>
- **Code Example Bad:** Red border or summary only
- **Severity:** High

### Result 3
- **Category:** Maps
- **Issue:** Cluster Dense Map Points
- **Platform:** Web
- **Description:** Thousands of overlapping map point markers hide each other and slow map rendering at low zoom
- **Do:** Cluster points at low zoom with a count label, set clusterMaxZoom, and zoom into a cluster on click or Enter
- **Don't:** Draw tens of thousands of individual or DOM markers at every zoom level
- **Code Example Good:** map.addSource('pts', {type: 'geojson', data: url, cluster: true, clusterMaxZoom: 14, clusterRadius: 50})
- **Code Example Bad:** map.addSource('pts', {type: 'geojson', data: url}) // 200k overlapping circles
- **Severity:** Medium

```
## form validation inline error (ux)
```
## UI Pro Max Search Results
**Domain:** ux | **Query:** form validation inline error
**Source:** ux-guidelines.csv | **Found:** 3 results

### Result 1
- **Category:** Forms / Accessibility
- **Issue:** Focusable Error Summary
- **Platform:** Web
- **Description:** An error summary for failed validation complements inline field errors and must be easy to find by keyboard and screen reader users
- **Do:** Place it at the top of the form; move focus to its heading or container after failed submit; link each item to its invalid field; retain inline errors
- **Don't:** Replace inline errors with a visual-only summary or move focus on every blur
- **Code Example Good:** <div role="alert" tabindex="-1" aria-labelledby="error-title"><h2 id="error-title">There is a problem</h2><a href="#email">Enter an email address</a></div>
- **Code Example Bad:** Toast only with no field links or focus target
- **Severity:** High

### Result 2
- **Category:** Forms
- **Issue:** Inline Validation
- **Platform:** All
- **Description:** Validate as user types or on blur
- **Do:** Validate on blur for most fields
- **Don't:** Validate only on submit
- **Code Example Good:** onBlur validation
- **Code Example Bad:** Submit-only validation
- **Severity:** Medium

### Result 3
- **Category:** Forms
- **Issue:** Error Placement
- **Platform:** All
- **Description:** Each invalid field needs an inline error connected to that field
- **Do:** Show a specific error below the input and reference it with aria-describedby
- **Don't:** Show only a top-level error without identifying each invalid field
- **Code Example Good:** <input aria-describedby="email-error"><p id="email-error">Enter an email address</p>
- **Code Example Bad:** Red border or summary only
- **Severity:** High

```
## loading skeleton progress upload (ux)
```
## UI Pro Max Search Results
**Domain:** ux | **Query:** loading skeleton progress upload
**Source:** ux-guidelines.csv | **Found:** 3 results

### Result 1
- **Category:** Feedback
- **Issue:** Progress Indicators
- **Platform:** All
- **Description:** Show progress for multi-step processes
- **Do:** Step indicators or progress bar
- **Don't:** No indication of progress
- **Code Example Good:** Step 2 of 4 indicator
- **Code Example Bad:** No step information
- **Severity:** Medium

### Result 2
- **Category:** Feedback
- **Issue:** Loading Indicators
- **Platform:** All
- **Description:** Loading feedback should match the expected wait and avoid flashing for near-instant work
- **Do:** Follow platform and component guidance; preserve layout focus and accessible busy status
- **Don't:** Apply one timing threshold to every operation or leave long waits unexplained
- **Code Example Good:** Stable skeleton or progress with aria-busy
- **Code Example Bad:** Flickering spinner or frozen UI
- **Severity:** High

### Result 3
- **Category:** Layout
- **Issue:** Content Jumping
- **Platform:** Web
- **Description:** Images badges validation text and skeleton replacements can shift nearby content when they update
- **Do:** Reserve appropriate space or keep async states in a stable content-driven container
- **Don't:** Insert compact text or media without a layout strategy
- **Code Example Good:** aspect-ratio for media; stable count slot for badges
- **Code Example Bad:** Badge insertion pushes toolbar actions
- **Severity:** High

```
## line chart comparison tooltip (chart)
```
## UI Pro Max Search Results
**Domain:** chart | **Query:** line chart comparison tooltip
**Source:** charts.csv | **Found:** 3 results

### Result 1
- **Data Type:** Multi-Variable Comparison
- **Keywords:** radar, spider, multi-variable, attributes, dimensions, comparison, accessible chart, keyboard accessible chart
- **Best Chart Type:** Radar / Spider Chart
- **Secondary Options:** Parallel Coordinates, Grouped Bar
- **When to Use:** Comparing multiple entities across the same fixed set of attributes (e.g., product feature comparison)
- **When NOT to Use:** Axes > 8 (unreadable); values need precise comparison (use grouped bar); audience unfamiliar with radar charts
- **Data Volume Threshold:** 2–3 datasets maximum per chart; 5–8 axes; beyond 8 axes switch to parallel coordinates
- **Color Guidance:** Single dataset: #0080FF at 20% fill. Multiple: distinct hues with 30% fill. Border: full opacity
- **Accessibility Grade:** deprecated: use Accessibility Risk
- **Accessibility Risk:** risk:conditional
- **Accessibility Notes:** Use line styles, point shapes, and direct series labels in addition to color. Do not rely on color alone.
- **A11y Fallback:** Raw data table and grouped-bar alternative plus comparison summary. Keyboard: focus reveals values; buttons toggle series.
- **Library Recommendation:** Chart.js, Recharts, ApexCharts
- **Interactive Level:** Hover + Toggle

### Result 2
- **Data Type:** Compare Categories
- **Keywords:** compare, categories, bar, comparison, ranking, accessible chart, keyboard accessible chart
- **Best Chart Type:** Bar Chart (Horizontal or Vertical)
- **Secondary Options:** Column Chart, Grouped Bar
- **When to Use:** Comparing discrete categories by magnitude; ranking or ordering is the core insight; categories ≤ 15
- **When NOT to Use:** Categories > 15 (use table or search); data has time dimension (use line); showing proportions (use waffle/stacked)
- **Data Volume Threshold:** <20 categories: vertical bar; 20–50: horizontal bar; >50: paginated table
- **Color Guidance:** Each bar: distinct color. Grouped: same hue family. Always sort descending by value
- **Accessibility Grade:** deprecated: use Accessibility Risk
- **Accessibility Risk:** risk:low
- **Accessibility Notes:** Use direct category/value labels and group outlines or patterns; never encode category solely by bar color. Do not rely on color alone.
- **A11y Fallback:** Visible sortable data table plus concise comparison summary. Keyboard: focus reveals hover values; focusable headers with Enter/Space sort and aria-sort reports direction.
- **Library Recommendation:** Chart.js, Recharts, D3.js
- **Interactive Level:** Hover + Sort

### Result 3
- **Data Type:** Geographic Data
- **Keywords:** geographic, map, location, region, geo, spatial, choropleth, accessible chart, keyboard accessible chart
- **Best Chart Type:** Choropleth Map or Bubble Map
- **Secondary Options:** Geographic Heat Map
- **When to Use:** Data has a regional/location dimension; spatial distribution is the core insight for the user
- **When NOT to Use:** Regions have very different sizes making visual comparison misleading (use bar); raw counts or totals on a choropleth (normalize to a rate or use proportional symbols); mobile-primary context
- **Data Volume Threshold:** <1000 regions: SVG; ≥1000: Canvas/WebGL (Deck.gl); global maps: tile-based rendering
- **Color Guidance:** Choropleth fills show normalized values only (per capita, per km2, percent); totals use proportional symbols. Sequential single-hue or colorblind-safe ramp (ColorBrewer, Viridis); diverging only around a meaningful midpoint; no rainbow. Categorized colors for discrete types. Legend with clear scale ...
- **Accessibility Grade:** deprecated: use Accessibility Risk
- **Accessibility Risk:** risk:conditional
- **Accessibility Notes:** Label regions directly and pair fills with boundaries or patterns; location meaning cannot depend on color alone.
- **A11y Fallback:** Sortable region table plus geographic summary. Keyboard: arrow keys or labeled pan buttons move the map; +/- buttons zoom; Enter drills into a focused region; Back returns.
- **Library Recommendation:** D3.js, Mapbox, Leaflet
- **Interactive Level:** Pan + Zoom + Drill

```
## bottom navigation tabs (ux)
```
## UI Pro Max Search Results
**Domain:** ux | **Query:** bottom navigation tabs
**Source:** ux-guidelines.csv | **Found:** 3 results

### Result 1
- **Category:** Navigation
- **Issue:** Sticky Navigation
- **Platform:** Web
- **Description:** Fixed nav should not obscure content
- **Do:** Add padding-top to body equal to nav height
- **Don't:** Let nav overlap first section content
- **Code Example Good:** pt-20 (if nav is h-20)
- **Code Example Bad:** No padding compensation
- **Severity:** Medium

### Result 2
- **Category:** Accessibility
- **Issue:** Keyboard Navigation
- **Platform:** Web
- **Description:** Web users need complete keyboard navigation with visible focus on every operable control
- **Do:** Keep tab order aligned with visual order and test every action without a pointer
- **Don't:** Keyboard traps or illogical tab order
- **Code Example Good:** tabIndex for custom order
- **Code Example Bad:** Unreachable elements
- **Severity:** High

### Result 3
- **Category:** Navigation
- **Issue:** Breadcrumbs
- **Platform:** Web
- **Description:** Show user location in site hierarchy
- **Do:** Use for sites with 3+ levels of depth
- **Don't:** Use for flat single-level sites
- **Code Example Good:** Home > Category > Product
- **Code Example Bad:** Only on deep nested pages
- **Severity:** Low

```
## dark mode contrast (ux)
```
## UI Pro Max Search Results
**Domain:** ux | **Query:** dark mode contrast
**Source:** ux-guidelines.csv | **Found:** 3 results

### Result 1
- **Category:** Typography
- **Issue:** Contrast Readability
- **Platform:** All
- **Description:** Body text needs good contrast
- **Do:** Use darker text on light backgrounds
- **Don't:** Gray text on gray background
- **Code Example Good:** text-gray-900 on white
- **Code Example Bad:** text-gray-400 on gray-100
- **Severity:** High

### Result 2
- **Category:** Accessibility
- **Issue:** Color Contrast
- **Platform:** All
- **Description:** Text must be readable against background
- **Do:** Minimum 4.5:1 ratio for normal text
- **Don't:** Low contrast text
- **Code Example Good:** #333 on white (7:1)
- **Code Example Bad:** #999 on white (2.8:1)
- **Severity:** High

### Result 3
- **Category:** Accessibility
- **Issue:** Focus Appearance
- **Platform:** Web
- **Description:** WCAG 2.2 AAA defines minimum area and contrast for focus indicators
- **Do:** Use an indicator at least as large as a 2 CSS px perimeter with 3:1 state contrast
- **Don't:** Present this enhanced AAA criterion as an AA requirement or use a thin low-contrast outline
- **Code Example Good:** outline: 2px solid currentColor; outline-offset: 2px
- **Code Example Bad:** box-shadow: 0 0 1px low-contrast
- **Severity:** Medium

```
## stack: jetpack-compose
```
## UI Pro Max Stack Guidelines
**Stack:** jetpack-compose | **Query:** map list screen performance accessibility
**Source:** stacks/jetpack-compose.csv | **Found:** 4 results

### Result 1
- **Category:** State
- **Guideline:** Avoid mutable collections
- **Description:** Immutable list/map
- **Do:** PersistentList
- **Don't:** MutableList
- **Code Good:** Stable UI
- **Code Bad:** Silent bug
- **Severity:** High
- **Docs URL:** https://developer.android.com/develop/ui/compose/state#other-supported-types-of-state
- **Applies To:** jetpack-compose 1.11.4 (current stable)
- **Status:** active
- **Verified At:** 2026-08-13

### Result 2
- **Category:** Accessibility
- **Guideline:** Content description
- **Description:** Accessible UI
- **Do:** contentDescription
- **Don't:** Ignore a11y
- **Code Good:** Inclusive
- **Code Bad:** A11y fail
- **Severity:** Medium
- **Docs URL:** https://developer.android.com/jetpack/compose/accessibility
- **Applies To:** jetpack-compose 1.11.4 (current stable)
- **Status:** active
- **Verified At:** 2026-08-13

### Result 3
- **Category:** Performance
- **Guideline:** Use key in Lazy
- **Description:** Provide stable keys
- **Do:** key=id
- **Don't:** No key
- **Code Good:** Stable list
- **Code Bad:** Item jump
- **Severity:** High
- **Docs URL:** https://developer.android.com/develop/ui/compose/lists#item-keys
- **Applies To:** jetpack-compose 1.11.4 (current stable)
- **Status:** active
- **Verified At:** 2026-08-13

### Result 4
- **Category:** Accessibility
- **Guideline:** Semantics
- **Description:** Use semantics API
- **Do:** Modifier.semantics
- **Don't:** None
- **Code Good:** Testable a11y
- **Code Bad:** Invisible
- **Severity:** Medium
- **Docs URL:** 
- **Applies To:** jetpack-compose 1.11.4 (current stable)
- **Status:** active
- **Verified At:** 2026-08-13

```
## stack: nextjs
```
## UI Pro Max Stack Guidelines
**Stack:** nextjs | **Query:** map list screen performance accessibility
**Source:** stacks/nextjs.csv | **Found:** 0 results

No matches. This is not a match with an empty value -- the query did not hit the database. Retry with broader/different keywords before falling back to general defaults, and say explicitly that no database match was found if you do fall back.
**Closest known terms:** accessible
```
