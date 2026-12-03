"use client";

import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useEffect, useRef } from "react";
import { GRADE_WORD, type Route } from "@/lib/routes";

const SAT = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
const OSM = "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";
/** The route's blue, as on the phone's nav view. */
export const ROUTE_BLUE = "#2E9BFF";

export interface RouteLeafletProps {
  route: Pick<Route, "points" | "corners" | "sideRoads">;
  /** when false, only the line (and start/end) */
  showCorners?: boolean;
  showSideRoads?: boolean;
}

function cornerIcon(n: number) {
  const w = n >= 100 ? 34 : n >= 10 ? 28 : 22;
  return L.divIcon({ className: "lb-cn lb-cn-route", html: `<span>${n}</span>`, iconSize: [w, 20], iconAnchor: [w / 2, 10] });
}

/** The planned route on satellite imagery: side roads faint, the route blue, corner numbers at the apexes. */
export default function RouteLeaflet({ route, showCorners = true, showSideRoads = true }: RouteLeafletProps) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!el.current || map.current) return;
    const m = L.map(el.current, { keyboard: true, zoomControl: true, attributionControl: true, zoomSnap: 0.5 });
    m.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
    const sat = L.tileLayer(SAT, { maxZoom: 21, maxNativeZoom: 19, attribution: "Imagery &copy; Esri, Maxar, Earthstar Geographics, and the GIS User Community" });
    const osm = L.tileLayer(OSM, { maxZoom: 21, maxNativeZoom: 19, subdomains: "abc", attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' });
    sat.addTo(m);
    L.control.layers({ Satellite: sat, Street: osm }, undefined, { position: "topright", collapsed: false }).addTo(m);
    L.control.scale({ metric: true, imperial: true, position: "bottomleft" }).addTo(m);
    layer.current = L.layerGroup().addTo(m);
    m.setView([39.5, -98.35], 4);
    map.current = m;
    const ro = new ResizeObserver(() => m.invalidateSize());
    ro.observe(el.current);
    return () => {
      ro.disconnect();
      m.remove();
      map.current = null;
    };
  }, []);

  useEffect(() => {
    const m = map.current;
    const g = layer.current;
    if (!m || !g) return;
    g.clearLayers();
    const pts = route.points as L.LatLngTuple[];
    if (pts.length < 2) return;
    if (showSideRoads) {
      for (const s of route.sideRoads) {
        L.polyline(s.points as L.LatLngTuple[], {
          color: "#dfe6ee",
          weight: s.paved ? 2 : 1.5,
          opacity: s.paved ? 0.55 : 0.45,
          dashArray: s.paved ? undefined : "4 5",
          interactive: false,
        }).addTo(g);
      }
    }
    L.polyline(pts, { color: "#05080a", weight: 8, opacity: 0.55, interactive: false, lineJoin: "round" }).addTo(g);
    L.polyline(pts, { color: ROUTE_BLUE, weight: 4.5, opacity: 1, interactive: false, lineJoin: "round" }).addTo(g);
    L.circleMarker(pts[0], { radius: 6, color: "#04160b", weight: 2, fillColor: "#3dd68c", fillOpacity: 1, interactive: false }).addTo(g);
    L.circleMarker(pts[pts.length - 1], { radius: 6, color: "#0c0e11", weight: 2, fillColor: "#e8ebef", fillOpacity: 1, interactive: false }).addTo(g);
    const tags: L.Marker[] = [];
    if (showCorners) {
      for (const c of route.corners) {
        const word = `${GRADE_WORD[c.grade] ?? ""} ${c.dir === "L" ? "left" : "right"}`.trim();
        tags.push(L.marker(c.apex, { icon: cornerIcon(c.n), keyboard: false, title: `Corner ${c.n}: ${word}`, alt: `Corner ${c.n}` }));
      }
    }
    // zoomed out, show a tag only where it has room (lower numbers win)
    const declutter = () => {
      const shown: L.Point[] = [];
      for (const mk of tags) {
        const p = m.latLngToContainerPoint(mk.getLatLng());
        const free = shown.every((q) => Math.abs(q.x - p.x) > 28 || Math.abs(q.y - p.y) > 22);
        if (free) {
          shown.push(p);
          if (!g.hasLayer(mk)) g.addLayer(mk);
        } else if (g.hasLayer(mk)) g.removeLayer(mk);
      }
    };
    m.fitBounds(L.latLngBounds(pts), { padding: [28, 28], maxZoom: 17, animate: false });
    declutter();
    m.on("zoomend", declutter);
    return () => {
      m.off("zoomend", declutter);
    };
  }, [route, showCorners, showSideRoads]);

  return <div ref={el} className="lb-map h-full w-full" role="region" aria-label="Route map: the planned route in blue with its corner numbers" />;
}
