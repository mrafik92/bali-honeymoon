#!/usr/bin/env node
// Fetches the real road geometry for every transfer and day trip in a trip's
// plans from the public OSRM demo server and caches it next to the content,
// so rendering stays offline and deterministic.
//
//   node scripts/fetch-routes.mjs content/<slug>          only missing routes
//   node scripts/fetch-routes.mjs content/<slug> --all    refetch everything

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadTrip, allRouteRequests, encodePolyline, decodePolyline, simplify } from "./lib/trip.mjs";

const dir = process.argv[2];
if (!dir) { console.error("Usage: fetch-routes.mjs content/<slug> [--all]"); process.exit(2); }
const refetch = process.argv.includes("--all");
const trip = loadTrip(dir);
const cache = refetch ? {} : { ...trip.routes };
const reqs = allRouteRequests(trip);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let fetched = 0;
for (const [key, req] of Object.entries(reqs)) {
  if (cache[key]) continue;
  const coords = req.points.map((p) => p.join(",")).join(";");
  const url = `https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=polyline`;
  let line = null;
  for (let attempt = 0; attempt < 3 && !line; attempt++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": "trip-page-builder" } });
      const j = await res.json();
      if (j.code === "Ok") line = decodePolyline(j.routes[0].geometry);
      else console.error(`  ${key}: OSRM said ${j.code}`);
    } catch (e) { console.error(`  ${key}: ${e.message}`); }
    if (!line) await sleep(1500);
  }
  if (!line) line = req.points; // fall back to straight hops so the page still renders
  line = simplify(line);
  cache[key] = encodePolyline(line);
  fetched++;
  console.error(`✓ ${key} (${line.length} points)`);
  await sleep(1100); // be polite to the demo server
}
// Drop routes no plan uses any more
for (const k of Object.keys(cache)) if (!reqs[k]) delete cache[k];
writeFileSync(join(dir, "routes.json"), JSON.stringify(cache, null, 1) + "\n");
console.error(`routes.json: ${Object.keys(cache).length} routes (${fetched} fetched)`);
