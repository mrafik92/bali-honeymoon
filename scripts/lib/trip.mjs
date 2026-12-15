// Shared trip logic: load a trip's content, run the scheduler for each plan,
// and work out where the couple (and the suitcases) are on every day.

import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { buildSchedule } from "../build-schedule.mjs";

export function loadTrip(dir) {
  const trip = JSON.parse(readFileSync(join(dir, "trip.json"), "utf8"));
  const routesFile = join(dir, "routes.json");
  const vaultFile = join(dir, "vault.enc.json");
  trip.routes = existsSync(routesFile) ? JSON.parse(readFileSync(routesFile, "utf8")) : {};
  trip.vault = existsSync(vaultFile) ? JSON.parse(readFileSync(vaultFile, "utf8")) : null;
  return trip;
}

export const byId = (list) => Object.fromEntries(list.map((x) => [x.id, x]));

// A trip has one airport (trip.airport), or several (trip.airports) when the
// plans fly in and out of different places; plan.arrive / plan.depart name them.
export const airportList = (trip) => trip.airports || [trip.airport];
export function airportOf(trip, id) {
  if (!id) return airportList(trip)[0];
  const a = airportList(trip).find((x) => x.id === id);
  if (!a) throw new Error(`unknown airport "${id}"`);
  return a;
}

// Drive times are stored as [low, high] minutes (Google's "typical" range).
// The scheduler and the validator work with the midpoint.
export const driveMid = (range) => (Array.isArray(range) ? Math.round((range[0] + range[1]) / 2) : range);
export const driveLabel = (range) => {
  if (!Array.isArray(range)) return range == null ? "" : `${range} min`;
  const [a, b] = range;
  if (b === 0) return "on site";
  return a === b ? `${a} min` : `${a}–${b} min`;
};
const mids = (drive = {}) => Object.fromEntries(Object.entries(drive).map(([k, v]) => [k, driveMid(v)]));

// The scheduler spec for one plan.
export function specFor(trip, plan) {
  const hotels = Object.fromEntries(plan.legs.map((l) => [l.region, l.stay]));
  const regionIds = plan.legs.map((l) => l.region);
  const group = (list, pick) => Object.fromEntries(regionIds.map((r) => [r, list.filter((x) => x.region === r).map(pick)]));
  return {
    tripSlug: trip.slug,
    startDate: trip.startDate,
    endDate: trip.endDate,
    seed: trip.seed ?? 1,
    splurgeCount: plan.splurgeCount ?? trip.splurgeCount ?? 3,
    driveCapMinutes: trip.driveCapMinutes ?? 60,
    regions: plan.legs.map((l) => ({ id: l.region, name: trip.regions.find((r) => r.id === l.region).name, days: l.days, nightsRange: [l.nights, l.nights] })),
    hotels,
    // "gentle" places are rest-day ideas; the scheduler only places full days out.
    activities: group(trip.places.filter((p) => !p.gentle), (a) => ({ id: a.id, name: a.name, score: a.score, drive: mids(a.drive) })),
    restaurants: group(trip.eats, (r) => ({ id: r.id, name: r.name, tier: r.tier, drive: mids(r.drive) })),
    restSuggestions: Object.fromEntries(regionIds.map((r) => [r, trip.regions.find((x) => x.id === r).restIdeas || []])),
    pins: plan.pins || [],
  };
}

// Days for one plan, enriched with the stay, the script, the route legs and the map focus.
export function buildPlan(trip, plan) {
  const spec = specFor(trip, plan);
  const days = buildSchedule(spec);
  const stays = byId(trip.stays), places = byId(trip.places), eats = byId(trip.eats);
  const N = days.length;
  const stayOf = (d) => spec.hotels[d.region];
  const pt = (x) => [x.lng, x.lat];
  return days.map((d, i) => {
    const stayId = stayOf(d);
    const stay = stays[stayId];
    const activity = d.activityId ? places[d.activityId] : null;
    const dinner = eats[d.dinnerId] || null;
    const transfer = (plan.transfers || {})[d.n] || null;
    const scriptId = (plan.script || {})[d.n];
    const script = scriptId ? trip.scripts[scriptId] : null;
    if (!script) throw new Error(`${plan.id}: day ${d.n} has no script`);
    if (script.kind !== d.status) throw new Error(`${plan.id}: day ${d.n} is a ${d.status} day but script "${scriptId}" is for ${script.kind} days`);
    const out = { ...d, stayId, stay, activity, dinner, transfer, script, scriptId };
    if (d.status === "rest") out.restSuggestion = script.title;
    if (d.status === "transfer") {
      if (!transfer) throw new Error(`${plan.id}: day ${d.n} is a transfer day with no transfers[${d.n}] entry`);
      const from = i === 0 ? airportOf(trip, plan.arrive) : stays[stayOf(days[i - 1])];
      const to = i === N - 1 ? airportOf(trip, plan.depart) : stay;
      const stops = transfer.stops || [];
      out.from = from; out.to = to; out.stops = stops;
      out.legKey = `leg:${from.id}>${stops.map((s) => s.id).concat(to.id).join(">")}`;
      out.legPoints = [pt(from), ...stops.map(pt), pt(to)];
      out.legMode = transfer.mode || "car";
    }
    if (activity) {
      out.tripKey = `trip:${stayId}>${activity.id}`;
      out.tripPoints = [pt(stay), ...(activity.route || [pt(activity)])];
    }
    return out;
  });
}

export function allRouteRequests(trip) {
  const reqs = {};
  for (const plan of trip.plans) {
    for (const d of buildPlan(trip, plan)) {
      if (d.legKey) reqs[d.legKey] = { points: d.legPoints, mode: d.legMode };
      if (d.tripKey) reqs[d.tripKey] = { points: d.tripPoints, mode: d.activity.mode || "car" };
    }
  }
  return reqs;
}

// ── polyline (precision 5) ───────────────────────────────────────────────
export function encodePolyline(coords) {
  let out = "", pLat = 0, pLng = 0;
  const enc = (v) => {
    v = v < 0 ? ~(v << 1) : v << 1;
    let s = "";
    while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; }
    return s + String.fromCharCode(v + 63);
  };
  for (const [lng, lat] of coords) {
    const iLat = Math.round(lat * 1e5), iLng = Math.round(lng * 1e5);
    out += enc(iLat - pLat) + enc(iLng - pLng);
    pLat = iLat; pLng = iLng;
  }
  return out;
}
export function decodePolyline(str) {
  const out = []; let i = 0, lat = 0, lng = 0;
  while (i < str.length) {
    for (const which of [0, 1]) {
      let res = 0, shift = 0, b;
      do { b = str.charCodeAt(i++) - 63; res |= (b & 31) << shift; shift += 5; } while (b >= 32);
      const d = res & 1 ? ~(res >> 1) : res >> 1;
      if (which === 0) lat += d; else lng += d;
    }
    out.push([lng / 1e5, lat / 1e5]);
  }
  return out;
}
// Douglas–Peucker, tolerance in degrees (0.00015 ≈ 16 m)
export function simplify(coords, tol = 0.00015) {
  if (coords.length < 3) return coords;
  const keep = new Uint8Array(coords.length); keep[0] = keep[coords.length - 1] = 1;
  const stack = [[0, coords.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = coords[a], [bx, by] = coords[b];
    const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy || 1e-12;
    let max = 0, idx = -1;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = coords[i];
      const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len));
      const ex = ax + t * dx - px, ey = ay + t * dy - py, dist = ex * ex + ey * ey;
      if (dist > max) { max = dist; idx = i; }
    }
    if (idx > -1 && max > tol * tol) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  return coords.filter((_, i) => keep[i]);
}
