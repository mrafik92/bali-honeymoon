#!/usr/bin/env node
// Deterministic trip scheduler. Pure function buildSchedule(spec) → Day[].
// CLI: node scripts/build-schedule.mjs <spec.json>  → prints day plan JSON to stdout.
//
// Spec additions (all optional, backwards compatible):
//   regions[].days        exact number of calendar days spent in that region
//                         (arrival day included). When every region has it,
//                         they must sum to the trip length and override the
//                         proportional split from nightsRange.
//   pins[]                { n, status?, activityId?, dinnerId?, afterTransfer? }
//                         fixed choices the scheduler builds around (e.g. Kecak
//                         on a given evening, the big splurge on a given night).
//                         afterTransfer: true lets a pinned activity fall on the
//                         day right after a transfer (a short stop with one
//                         full day).
//   restSuggestions       an array (shared) OR { <regionId>: string[] }.

import { readFileSync } from "node:fs";

// ── seeded PRNG ──────────────────────────────────────────────────────────
function mulberry32(seed) {
  let s = seed | 0;
  return function () {
    s = (s + 0x6D2B79F5) | 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffleInPlace(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// ── date helpers ─────────────────────────────────────────────────────────
function daysBetween(start, end) {
  const a = Date.parse(start), b = Date.parse(end);
  return Math.round((b - a) / 86400000) + 1; // inclusive
}
function addDays(start, n) {
  const d = new Date(Date.parse(start));
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// ── step 1: which region is each day in ──────────────────────────────────
function allocateRegions(spec, N) {
  const regions = spec.regions;
  const dayRegion = new Array(N);
  const explicit = regions.every((r) => Number.isInteger(r.days) && r.days > 0);
  if (explicit) {
    const sum = regions.reduce((s, r) => s + r.days, 0);
    if (sum !== N) throw new Error(`regions[].days sum to ${sum}, but the trip has ${N} days`);
    let cursor = 0;
    for (const r of regions) for (let k = 0; k < r.days; k++) dayRegion[cursor++] = r.id;
    return dayRegion;
  }
  // Proportional to nightsRange[0] (original behaviour)
  const totalNights = regions.reduce((s, r) => s + r.nightsRange[0], 0);
  let cursor = 0;
  for (let i = 0; i < regions.length; i++) {
    const r = regions[i];
    const isLast = i === regions.length - 1;
    const count = isLast ? N - cursor : Math.max(1, Math.round((r.nightsRange[0] / totalNights) * N));
    for (let k = 0; k < count && cursor + k < N; k++) dayRegion[cursor + k] = r.id;
    cursor += count;
  }
  while (cursor < N) { dayRegion[cursor] = regions[regions.length - 1].id; cursor++; }
  return dayRegion;
}

// ── core ─────────────────────────────────────────────────────────────────
export function buildSchedule(spec) {
  const N = daysBetween(spec.startDate, spec.endDate);
  if (N < 1) throw new Error("endDate before startDate");
  const rng = mulberry32(spec.seed);
  const pins = new Map((spec.pins || []).map((p) => [p.n, p]));
  for (const n of pins.keys()) if (n < 1 || n > N) throw new Error(`pin for day ${n} is outside 1..${N}`);

  const dayRegion = allocateRegions(spec, N);
  const restaurantsOf = (region) => spec.restaurants[region] || [];
  const tierOf = (region, id) => restaurantsOf(region).find((x) => x.id === id)?.tier ?? null;

  // Step 2: status per day
  const status = new Array(N).fill("tbd");
  status[0] = "transfer";
  status[N - 1] = "transfer";
  for (let i = 0; i < N - 1; i++) {
    if (dayRegion[i] !== dayRegion[i + 1]) status[i + 1] = "transfer"; // arrival in a new region
  }
  // Pinned statuses (transfer days are fixed by the route and cannot be pinned away)
  for (const [n, p] of pins) {
    const i = n - 1;
    if (status[i] === "transfer") {
      if (p.activityId || (p.status && p.status !== "transfer")) throw new Error(`day ${n} is a transfer day; it cannot be pinned to ${p.activityId ? "an activity" : p.status}`);
      continue;
    }
    if (p.activityId) status[i] = "active";
    else if (p.status) status[i] = p.status;
  }
  // Day after every transfer = rest
  for (let i = 0; i < N - 1; i++) {
    if (status[i] === "transfer" && status[i + 1] === "tbd") status[i + 1] = "rest";
  }
  if (N < 4) {
    // Sub-4-day trips: skip alternation, every middle day is active
    for (let i = 1; i < N - 1; i++) if (status[i] === "tbd") status[i] = "active";
  } else {
    // Alternate relative to the neighbours: a free day is active unless the
    // day before is active, or the day after is already (pinned) active.
    for (let i = 0; i < N; i++) {
      if (status[i] !== "tbd") continue;
      const prevActive = i > 0 && status[i - 1] === "active";
      const nextActive = i < N - 1 && status[i + 1] === "active";
      status[i] = prevActive || nextActive ? "rest" : "active";
    }
  }
  for (let i = 0; i < N - 1; i++) {
    if (status[i] === "active" && status[i + 1] === "active") throw new Error(`pins make days ${i + 1} and ${i + 2} both active`);
    if (status[i] === "transfer" && status[i + 1] === "active" && !pins.get(i + 2)?.afterTransfer) throw new Error(`pins make day ${i + 2} active right after a transfer`);
  }

  // Step 3: assign activities per region
  const activityByDay = new Array(N).fill(null);
  for (const [n, p] of pins) if (p.activityId) activityByDay[n - 1] = p.activityId;
  for (const region of spec.regions) {
    const hotel = spec.hotels[region.id];
    const pinnedHere = new Set(activityByDay.filter((id, i) => id && dayRegion[i] === region.id));
    const eligible = (spec.activities[region.id] || [])
      .filter((a) => (a.drive[hotel] ?? Infinity) <= spec.driveCapMinutes)
      .filter((a) => !pinnedHere.has(a.id))
      .slice()
      .sort((a, b) => b.score - a.score);
    // Shuffle ties within equal-score groups using the seeded RNG
    let i = 0;
    while (i < eligible.length) {
      let j = i;
      while (j < eligible.length && eligible[j].score === eligible[i].score) j++;
      if (j - i > 1) {
        const group = eligible.slice(i, j);
        shuffleInPlace(group, rng);
        for (let k = 0; k < group.length; k++) eligible[i + k] = group[k];
      }
      i = j;
    }
    const pool = eligible.map((a) => a.id);
    let pi = 0;
    for (let d = 0; d < N; d++) {
      if (dayRegion[d] !== region.id || status[d] !== "active" || activityByDay[d]) continue;
      if (pi >= pool.length) { status[d] = "rest"; continue; }
      activityByDay[d] = pool[pi++];
    }
  }

  // Step 4: assign dinners
  const dinnerByDay = new Array(N).fill(null);
  for (const [n, p] of pins) if (p.dinnerId) dinnerByDay[n - 1] = p.dinnerId;
  const isSplurge = (i) => i >= 0 && i < N && tierOf(dayRegion[i], dinnerByDay[i]) === "splurge";

  // Splurges: pinned ones count; the rest go on the last active day of each
  // region that does not have one yet — never on transfer days, never back-to-back.
  let splurgesLeft = (spec.splurgeCount ?? 0) - dinnerByDay.filter((_, i) => isSplurge(i)).length;
  const regionHasSplurge = new Set(dayRegion.filter((r, i) => isSplurge(i)));
  const lastActivePerRegion = {};
  for (let i = 0; i < N; i++) if (status[i] === "active") lastActivePerRegion[dayRegion[i]] = i;
  for (const region of spec.regions) {
    if (splurgesLeft <= 0) break;
    const idx = lastActivePerRegion[region.id];
    if (idx === undefined || regionHasSplurge.has(region.id) || dinnerByDay[idx]) continue;
    if (isSplurge(idx - 1) || isSplurge(idx + 1)) continue;
    const hotel = spec.hotels[region.id];
    const splurges = restaurantsOf(region.id)
      .filter((r) => r.tier === "splurge")
      .sort((a, b) => (a.drive[hotel] ?? Infinity) - (b.drive[hotel] ?? Infinity));
    if (!splurges.length) continue;
    dinnerByDay[idx] = splurges[0].id;
    regionHasSplurge.add(region.id);
    splurgesLeft--;
  }

  // Everything else: cheap ~70% / mid ~30%, closest first, preferring places
  // not yet used in this region so the same warung doesn't come up every night.
  const used = {};
  const markUsed = (region, id) => { (used[region] = used[region] || new Map()).set(id, ((used[region] || new Map()).get(id) || 0) + 1); };
  for (let i = 0; i < N; i++) if (dinnerByDay[i]) markUsed(dayRegion[i], dinnerByDay[i]);
  for (let i = 0; i < N; i++) {
    if (dinnerByDay[i]) continue;
    const region = dayRegion[i];
    const hotel = spec.hotels[region];
    const wantMid = rng() < 0.30;
    const tierOrder = wantMid ? ["mid", "cheap"] : ["cheap", "mid"];
    const uses = (id) => (used[region] && used[region].get(id)) || 0;
    const byDrive = (a, b) => (a.drive[hotel] ?? Infinity) - (b.drive[hotel] ?? Infinity);
    let picked = null;
    for (const tier of tierOrder) {
      const fresh = restaurantsOf(region).filter((r) => r.tier === tier && uses(r.id) === 0).sort(byDrive);
      if (fresh.length) { picked = fresh[0]; break; }
    }
    if (!picked) {
      // Everything has been used once: reuse the least-used, then closest, cheap/mid place
      const reuse = restaurantsOf(region)
        .filter((r) => r.tier !== "splurge")
        .sort((a, b) => uses(a.id) - uses(b.id) || byDrive(a, b));
      picked = reuse[0] || restaurantsOf(region)[0] || null;
    }
    if (picked) {
      dinnerByDay[i] = picked.id;
      markUsed(region, picked.id);
    }
  }

  // Step 5: rest suggestions (shared bank or one bank per region), no repeats within a region if avoidable
  const suggestionByDay = new Array(N).fill(null);
  const usedSuggestions = {};
  for (let i = 0; i < N; i++) {
    if (status[i] !== "rest") continue;
    const region = dayRegion[i];
    const rs = spec.restSuggestions;
    const bank = Array.isArray(rs) ? rs : (rs && rs[region]) || [];
    if (!bank.length) continue;
    const seen = (usedSuggestions[region] = usedSuggestions[region] || new Set());
    let k = (spec.seed + (i + 1)) % bank.length;
    for (let tries = 0; tries < bank.length && seen.has(bank[k]); tries++) k = (k + 1) % bank.length;
    suggestionByDay[i] = bank[k];
    seen.add(bank[k]);
  }

  // Assemble
  const out = [];
  for (let i = 0; i < N; i++) {
    out.push({
      n: i + 1,
      date: addDays(spec.startDate, i),
      region: dayRegion[i],
      status: status[i],
      activityId: status[i] === "active" ? activityByDay[i] : null,
      dinnerId: dinnerByDay[i],
      restSuggestion: status[i] === "rest" ? suggestionByDay[i] : null,
    });
  }
  return out;
}

// CLI
if (import.meta.url === `file://${process.argv[1]}`) {
  const file = process.argv[2];
  if (!file) { console.error("Usage: build-schedule.mjs <spec.json>"); process.exit(2); }
  const spec = JSON.parse(readFileSync(file, "utf8"));
  const days = buildSchedule(spec);
  process.stdout.write(JSON.stringify(days, null, 2) + "\n");
}
