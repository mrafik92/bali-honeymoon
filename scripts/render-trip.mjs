#!/usr/bin/env node
// Renders a trip from content/<slug>/ into trips/<slug>/index.html using the
// Atlas template (templates/atlas/). Everything is inlined into one file.
//
//   node scripts/render-trip.mjs content/<slug> [out.html]

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadTrip, buildPlan, specFor, byId, driveMid, driveLabel, airportList } from "./lib/trip.mjs";
import { sunTimes, moon, moonSvg } from "./lib/sky.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = process.argv[2];
if (!dir) { console.error("Usage: render-trip.mjs content/<slug> [out.html]"); process.exit(2); }
const trip = loadTrip(dir);
const out = process.argv[3] || join(ROOT, "trips", trip.slug, "index.html");

// ── helpers ──────────────────────────────────────────────────────────────
const h = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const img = (id, w = 900) => `https://images.unsplash.com/${id}?auto=format&fit=crop&w=${w}&q=70`;
const mapsUrl = (q) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
const DOW = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MON = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const dt = (iso) => new Date(iso + "T00:00:00Z");
const dayShort = (iso) => `${DOW[dt(iso).getUTCDay()].slice(0, 3)} ${dt(iso).getUTCDate()} ${MON[dt(iso).getUTCMonth()]}`;
const dayLong = (iso) => `${DOW[dt(iso).getUTCDay()]} ${dt(iso).getUTCDate()} ${MON[dt(iso).getUTCMonth()]} ${dt(iso).getUTCFullYear()}`;
const fill = (text, vars) => String(text).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
const stays = byId(trip.stays), places = byId(trip.places), eats = byId(trip.eats), regions = byId(trip.regions);
const cap = trip.driveCapMinutes ?? 60;
// Destination wording. Everything defaults to the Bali page's original text.
const PLACE = trip.place || "Bali";
const MONTH = trip.monthLabel || "June 2027";
const T_ = trip.text || {};
const MODE_ICON = { car: "🚗", train: "🚄", flight: "✈️", ferry: "⛴" };
const TIER = { cheap: "Cheap", mid: "Mid-range", splurge: "Big night" };
const STATUS = { active: "Day out", rest: "Rest day", transfer: "Travel day" };
// What a step of the day is, shown as the bubble on the timeline (flow steps may carry { k, at }).
const KIND = { train: "🚄", car: "🚗", flight: "✈️", walk: "🚶", boat: "🛶", sight: "🏯", nature: "⛰️", fun: "🎢", food: "🍜", prayer: "🕌", rest: "🛏️", spa: "💆", shop: "🛍️", show: "🎭", craft: "🏺", beach: "🏖️", photo: "📷", hotel: "🛎️", night: "🌙", sun: "🌅", pack: "🧳" };
const spotsById = byId(trip.spots || []);
// A step's place: an id from places, eats, stays, spots, airports or the day's transfer stops, or an inline { name, lat, lng }.
function placeOf(at, d) {
  if (!at) return null;
  if (typeof at === "object") return { id: at.id || `${at.lat},${at.lng}`, name: at.name, lat: at.lat, lng: at.lng };
  const x = places[at] || eats[at] || stays[at] || spotsById[at] || airportList(trip).find((a) => a.id === at) || ((d.transfer || {}).stops || []).find((s) => s.id === at);
  if (!x) throw new Error(`day ${d.n}: flow step points at unknown place "${at}"`);
  return { id: at, name: x.short || x.name, lat: x.lat, lng: x.lng, anchor: places[at] ? `place-${at}` : eats[at] ? `eat-${at}` : stays[at] ? `stay-${at}` : null };
}
// The day's steps with their numbered map pins. The hotel itself never gets a number (it has its own marker).
function daySteps(plan, d) {
  const vars = { ...(plan.vars || {}), stay: d.stay.short, mins: d.transfer ? d.transfer.mins : "" };
  const pins = [];
  const steps = d.script.flow.map(([t, x, m = {}]) => {
    const at = placeOf(m.at, d);
    let pin = null;
    if (at && at.id !== d.stayId) {
      pin = pins.find((p) => p.id === at.id);
      if (!pin) { pin = { ...at, n: pins.length + 1, k: m.k || null }; pins.push(pin); }
    }
    return { t: fill(t, vars), x: fill(x, vars), k: m.k || null, at, pin, home: at && at.id === d.stayId };
  });
  return { steps, pins };
}
const ROLE = { "yours-top": ["Top of your shortlist", " ribbon--villa"], yours: ["Your shortlist", " ribbon--alt"], pick: ["The pick", ""], villa: ["Villa Week pick", " ribbon--villa"], alt: ["Alternative", " ribbon--alt"], budget: ["Saves money", " ribbon--alt"], dream: ["Dream upgrade", " ribbon--dream"] };

const plans = trip.plans.map((p) => ({ ...p, spec: specFor(trip, p), days: buildPlan(trip, p) }));
// Each plan gets a colour and a letter (A, B) so days, stays, places and tables can be told apart at a glance.
const PLAN_COLORS = ["#b8412c", "#1f7a8c", "#7b5ea7"];
plans.forEach((p, i) => { p.color = p.color || PLAN_COLORS[i % PLAN_COLORS.length]; p.letter = (p.label.match(/^([A-Z])\s*·/) || [])[1] || String.fromCharCode(65 + i); });
// With a single plan there is nothing to tell apart: no letters, no plan switch.
const SINGLE = plans.length === 1;
const ptext = (p, text) => (SINGLE ? text : `${p.letter} · ${text}`);
const badge = (p, text, soft) => `<span class="pbadge${soft ? " pbadge--soft" : ""}" style="--c:${p.color}">${h(text)}</span>`;
const planCss = plans.map((p) => `[data-plan="${p.id}"] { --plan: ${p.color}; }` + (SINGLE ? "" : "\n" +
  plans.filter((q) => q.id !== p.id).map((q) => `body[data-plan="${p.id}"] .only-${q.id}`).join(", ") + " { display: none !important; }")).join("\n");
const dayList = (ns) => (ns.length === 1 ? `Day ${ns[0]}` : `Days ${ns.join(", ")}`);
// Which plan uses this stay / place / table, and on which days
const stayBadges = (s) => plans.map((p) => { const l = p.legs.find((x) => x.stay === s.id); return l ? badge(p, ptext(p, `${l.nights} nights`)) : ""; }).join("");
const useBadges = (x, key) => plans.map((p) => {
  // A place can also be the point of a travel day (a stop on the way), listed in that day's script.places.
  const ns = p.days.filter((d) => (d[key] && d[key].id === x.id) || (key === "activity" && ((d.script || {}).places || []).includes(x.id))).map((d) => d.n);
  if (ns.length) return badge(p, ptext(p, dayList(ns)));
  return stayIn(p, x.region) ? badge(p, ptext(p, "if you have time"), true) : "";
}).join("");
const stayIn = (plan, regionId) => (plan.legs.find((l) => l.region === regionId) || {}).stay || null;

// Drive chips: one per plan, shown only while that plan is selected.
function driveChips(item) {
  return plans.map((p) => {
    const sid = stayIn(p, item.region);
    if (!sid) return `<span class="chip only-${p.id}">Not on the ${h(p.short)} route</span>`;
    const d = (item.drive || {})[sid];
    if (!d) return `<span class="chip only-${p.id}">${item.icon || "🚗"} from ${h(stays[sid].short)}: not measured</span>`;
    const over = driveMid(d) > cap ? ` · over the ${cap}-minute rule` : "";
    return `<span class="chip only-${p.id}">${item.icon || "🚗"} ${d[1] === 0 ? "At " + h(stays[sid].short) : h(driveLabel(d)) + " from " + h(stays[sid].short)}${over}</span>`;
  }).join("");
}

// ── sky ──────────────────────────────────────────────────────────────────
const skyOf = (d) => {
  const s = sunTimes(d.date, d.stay.lat, d.stay.lng), m = moon(d.date);
  return { ...s, m, event: trip.calendar[d.date] || null };
};

// ── day cards ────────────────────────────────────────────────────────────
function driverMessage(plan, d) {
  const t = d.transfer, first = d.n === 1, last = d.n === plan.days.length;
  const lines = ["Hello! We would like to book a private car with a driver."];
  lines.push(`Date: ${dayLong(d.date)}${first ? " (flight number and landing time to follow)" : last ? ", pickup " + t.time : ", pickup " + t.time}`);
  lines.push(`From: ${first ? d.from.name + ", arrivals hall" : d.from.name}`);
  for (const s of d.stops) lines.push(`Stop: ${s.name} (${s.note}). Please stay with the car and the bags.`);
  lines.push(`To: ${d.to.name}`);
  lines.push(trip.carLine || "We are 2 passengers with 3 large suitcases and 2 cabin bags, so we need a 6–7 seat car (Innova, Zenix or HiAce) with the third row folded.");
  lines.push("Please confirm the total price including fuel, parking and tolls. Thank you!");
  return lines.join("\n");
}

function swapList(plan, d) {
  const usedActs = new Set(plan.days.map((x) => x.activityId).filter(Boolean));
  const pool = trip.places.filter((p) => p.region === d.region && p.id !== d.activityId && !usedActs.has(p.id) && (d.status === "active" ? !p.gentle : p.gentle) && (p.drive || {})[d.stayId]);
  const usedDinners = new Set(plan.days.filter((x) => x.region === d.region).map((x) => x.dinnerId));
  const tables = trip.eats.filter((e) => !e.hidden && e.region === d.region && !usedDinners.has(e.id) && (e.drive || {})[d.stayId]).sort((a, b) => driveMid(a.drive[d.stayId]) - driveMid(b.drive[d.stayId])).slice(0, 3);
  if (d.status === "transfer" || (!pool.length && !tables.length)) return "";
  const li = (x, extra) => `<li><b>${h(x.name)}</b> · ${h(driveLabel(x.drive[d.stayId]))}${driveMid(x.drive[d.stayId]) > cap ? ` (over the ${cap}-minute rule)` : ""}${extra ? " · " + h(extra) : ""}</li>`;
  return `<details class="swap"><summary>Not in the mood? Swap ideas ▾</summary><ul>${pool.map((p) => li(p, p.vibe)).join("")}${tables.map((e) => li(e, `${TIER[e.tier].toLowerCase()} dinner, about $${e.usd} each`)).join("")}</ul></details>`;
}

function dayCard(plan, d) {
  const s = d.script, sky = skyOf(d);
  const vars = { ...(plan.vars || {}), stay: d.stay.short, mins: d.transfer ? d.transfer.mins : "" };
  const region = regions[d.region];
  const tags = `<span class="tag tag--${d.status}">${h(s.tag || STATUS[d.status])}</span><span class="tag">${h(d.n === plan.days.length ? "Homeward" : region.name)}</span>`;
  const skyLine = `<div class="sky"><span>☀ <b>${sky.sunrise}</b> to <b>${sky.sunset}</b></span><span>${moonSvg(sky.m, 14)} ${h(sky.m.name)}</span>${sky.event ? `<span>◆ <b>${h(sky.event.label)}</b></span>` : ""}</div>`;
  const { steps } = daySteps(plan, d);
  const anyKind = steps.some((x) => x.k);
  const flow = `<ol class="flow${anyKind ? " flow--k" : ""}">${steps.map((x) => {
    const icon = x.k ? `<i class="fk" aria-hidden="true">${KIND[x.k] || "•"}</i>` : "";
    const where = x.pin ? `<button class="fpin" type="button" data-fly="${x.pin.lng},${x.pin.lat}" data-fly-name="${h(x.pin.name)}" title="Show ${h(x.pin.name)} on the map"><span>${x.pin.n}</span>${h(x.pin.name)}</button>` : "";
    return `<li${x.k ? ` data-k="${x.k}"` : ""}>${icon}<b>${h(x.t)}</b><span class="fx">${h(x.x)}</span>${where}</li>`;
  }).join("")}</ol>`;
  const glance = s.glance ? `<div class="glance">${s.glance.map(([when, what, k]) => `<div><small>${k && KIND[k] ? KIND[k] + " " : ""}${h(when)}</small><span>${h(what)}</span></div>`).join("")}</div>` : "";
  const chips = [`<span class="chip">🛏 ${h(d.n === plan.days.length ? "Flying home" : d.stay.short)}</span>`];
  if (d.activity) {
    const a = d.activity;
    chips.push(`<span class="chip">${a.icon || "🚗"} ${h(driveLabel(a.drive[d.stayId]))} each way</span>`, `<span class="chip">${h(a.cost)}</span>`,
      `<span class="chip"><a href="#place-${a.id}">Details ↓</a></span>`, `<span class="chip"><a href="${mapsUrl(a.maps + " " + PLACE)}" target="_blank" rel="noopener">Map ↗</a></span>`);
  }
  if (d.transfer) chips.push(`<span class="chip">${MODE_ICON[d.transfer.mode || "car"]} ${h(d.transfer.mins)} · ${d.transfer.km.toLocaleString("en")} km</span>`, `<span class="chip">${h(d.transfer.price)}</span>`);
  let dinner = "";
  if (d.dinner) {
    const e = d.dinner, dr = (e.drive || {})[d.stayId];
    dinner = e.hidden ? `<div class="dinner">Dinner · <b>${h(e.name)}</b><br>${h(e.sig)}.</div>` : `<div class="dinner">Dinner · <b>${h(e.name)}</b><span class="tier${e.tier === "splurge" ? " tier--splurge" : ""}">${TIER[e.tier]}</span><br>${h(e.sig)}. About $${h(e.usd)} each${dr && dr[1] > 0 ? ` · ${h(driveLabel(dr))} away` : ""}. <a href="#eat-${e.id}">More ↓</a></div>`;
  }
  const eventNote = sky.event ? `<p class="bagsline"><span>◆</span><span><b>${h(sky.event.label)}.</b> ${h(sky.event.note)}</span></p>` : "";
  let bags = "", copy = "";
  if (d.status === "transfer") {
    const msgId = `msg-${plan.id}-${d.n}`;
    bags = `<p class="bagsline"><span>🧳</span><span>${d.transfer.bags ? h(d.transfer.bags) : d.n === plan.days.length ? "Three suitcases to the bell desk at noon, then into a van or the hotel car. Weigh them tonight: each under 23 kg." : d.n === 1 ? "Three suitcases and two cabin bags need a 6–7 seat car with the third row folded. A porter at the kerb is worth the tip." : "All three bags move today. Porters load at this end and unload at the other; the driver stays with the car at the stop."}</span></p>`;
    const t = d.transfer, msg = t.message ? [].concat(t.message).join("\n") : driverMessage(plan, d);
    copy = `<details class="copybox"><summary>${h(t.messageLabel || "A ready-made message for your driver")} ▾</summary><pre id="${msgId}">${h(msg)}</pre><button class="btn btn--line btn--sm" type="button" data-copy="${msgId}">${h(t.copyLabel || "Copy the message")}</button></details>`;
  }
  return `<section class="chapter only-${plan.id}" data-ch="day" data-plan="${plan.id}" data-day="${d.n}" id="${plan.id}-day-${d.n}">
<article class="card day">
<div class="day-top"><span class="day-n">${SINGLE ? "" : badge(plan, plan.letter) + " "}Day <b>${d.n}</b> · ${h(dayShort(d.date))}</span><span class="tags">${tags}</span></div>
${skyLine}
<img class="day-img" src="${img(s.img, 900)}" alt="" loading="lazy" decoding="async">
<div class="day-body">
<h3>${h(s.title)}</h3>
<p class="vibe">${h(s.vibe)}</p>
${glance}
${s.glance ? `<h4 class="flow-h">Hour by hour</h4>` : ""}
${flow}
<div class="meta">${chips.join("")}</div>
${dinner}
${s.tip ? `<p class="tipline">${h(fill(s.tip, vars))}</p>` : ""}
${eventNote}${bags}${copy}
${swapList(plan, d)}
</div>
</article>
</section>`;
}

// ── story ────────────────────────────────────────────────────────────────
const bar = `<header class="bar">
<a class="home-link" href="../../" aria-label="All honeymoons" title="All honeymoons">‹</a><a class="brand" href="#top"><b>${h(trip.title)}</b><span>${h(MONTH)}</span></a>
<nav aria-label="Sections"><a href="#stays">Stays</a><a href="#places">Places</a><a href="#eat">Eat</a><a href="#bags">Bags</a><a href="#ready">Get ready</a><a href="#budget">Budget</a></nav>
${SINGLE ? "" : `<div class="seg" role="group" aria-label="Choose a plan">${plans.map((p, i) => `<button type="button" data-set-plan="${p.id}" aria-pressed="${i === 0}" style="--c:${p.color}" title="${h(p.label)}"><i class="pdot"></i><span class="seg-long">${h(p.short)}</span><span class="seg-short">${h(p.letter)}</span></button>`).join("")}</div>`}
<button class="ghost" type="button" data-explore>◎ <span class="lbl">Explore the map</span></button>
</header>
<div class="explore-ui">
<button class="fchip fchip--back" type="button" data-explore>← Back to the story</button>
<button class="fchip" type="button" data-filter="stays" aria-pressed="true">Stays</button>
<button class="fchip" type="button" data-filter="do" aria-pressed="true">Things to do</button>
<button class="fchip" type="button" data-filter="eat" aria-pressed="false">Food</button>
<button class="fchip" type="button" data-sat aria-pressed="false">Satellite</button>
</div>
<div class="legend"><div><i style="background:#c5603a"></i>Where you stay</div><div><i style="background:#a98a6a"></i>Other stays I looked at</div><div><i style="background:#2f6b52"></i>Things to do</div><div><i style="background:#e6a23c"></i>Food</div><div><i style="background:#0d3b47"></i>Airport</div></div>`;

const hero = `<section class="chapter chapter--hero" id="top" data-ch="intro">
<div class="hero">
<p class="eyebrow">${h(trip.hero.eyebrow)}</p>
<h1>${trip.hero.h1 ? `${h(trip.hero.h1[0])}<em>${h(trip.hero.h1[1])}</em>` : "Bali,<em>just married</em>"}</h1>
<p class="lede">${h(trip.hero.lede)}</p>
<div class="count" aria-label="Countdown to arrival"></div>
<div class="cta"><a class="btn btn--gold" href="#choose">Start the journey ↓</a><button class="btn btn--glass" type="button" data-play>▶ Play all 14 days</button><button class="btn btn--glass" type="button" data-explore>Explore the map</button></div>
<p class="scroll-hint">Scroll</p>
</div>
</section>`;

// Day-by-day overview under the plan card (trip.overview: true): every move with how and when,
// and every stay with its dates, city, hotel and nights. Each line jumps to its day card.
const ovDate = (iso, addDays = 0) => { const d = dt(iso); d.setUTCDate(d.getUTCDate() + addDays); return d; };
const ovShort = (d) => `${DOW[d.getUTCDay()].slice(0, 3)} ${d.getUTCDate()}`;
function overview(p) {
  const rows = [];
  const lastN = p.days.length;
  p.days.forEach((d, i) => {
    const leg = p.legs.find((l) => l.region === d.region);
    const firstOfStay = d.n !== lastN && !(i > 0 && p.days[i - 1].region === d.region);
    if (firstOfStay) {
      const a = ovDate(d.date), b = ovDate(d.date, leg.nights);
      const range = a.getUTCMonth() === b.getUTCMonth() ? `${a.getUTCDate()}–${b.getUTCDate()} ${MON[b.getUTCMonth()].slice(0, 3)}` : `${a.getUTCDate()} ${MON[a.getUTCMonth()].slice(0, 3)} – ${b.getUTCDate()} ${MON[b.getUTCMonth()].slice(0, 3)}`;
      rows.push(`<li class="ov-stay"><a href="#${p.id}-day-${d.n}"><span class="ov-d">${h(range)}</span><span class="ov-t"><b>${h(regions[d.region].name)}</b><small>${h(stays[leg.stay].short)}</small></span><span class="ov-n">${leg.nights} night${leg.nights === 1 ? "" : "s"}</span></a></li>`);
    }
    const s = d.script, t = d.transfer;
    const icon = d.status === "transfer" ? (d.n === 1 || d.n === lastN ? "✈️" : MODE_ICON[(t || {}).mode || "car"]) : s.icon || (d.status === "active" ? "◆" : "◇");
    const line = s.glance ? s.glance.map((g) => g[1]).join(" · ") : t ? t.overview || t.how : s.vibe;
    rows.push(`<li class="ov-day ov-day--${d.status}"><a href="#${p.id}-day-${d.n}"><span class="ov-d">${h(ovShort(ovDate(d.date)))}</span><span class="ov-i" aria-hidden="true">${icon}</span><span class="ov-t"><b>${h(s.title)}</b><small>${h(line)}</small></span></a></li>`);
  });
  return `<div class="ov only-${p.id}"><h4>Day by day <span>· tap a day to jump to it</span></h4><ol>${rows.join("")}</ol></div>`;
}

const choose = `<section class="chapter" id="choose" data-ch="choose">
<div class="card choose">
<p class="eyebrow">${h(trip.datesLong)}</p>
<h2>${h(T_.chooseTitle || (SINGLE ? "The route" : "Two ways to do it"))}</h2>
<p>${h(T_.choose || "Same island, same last week of sunsets. Pick one and the map, the days and the budget all follow. You can switch at any time from the top bar.")}</p>
${plans.map((p, i) => `<button class="opt" type="button" data-set-plan="${p.id}" aria-pressed="${i === 0}" style="--c:${p.color}">
<h3>${h(p.label)}<small>${h(p.tagline)}</small></h3>
<p>${h(p.blurb)}</p>
<div class="facts">${p.facts.map(([v, l]) => `<div><b>${h(v)}</b><span>${h(l)}</span></div>`).join("")}</div>
</button>`).join("\n")}
${trip.overview ? plans.map(overview).join("\n") : ""}
</div>
</section>`;

const outro = `<section class="chapter" data-ch="outro">
<div class="card choose">
<p class="eyebrow">That is the journey</p>
<h2>Now the details</h2>
<p>${h(T_.outro || "Below: every stay and why it made the cut, the places, the tables, the three suitcases, the paperwork and a budget you can play with.")}</p>
<div class="cta" style="justify-content:flex-start;margin-top:14px"><a class="btn btn--ink btn--sm" href="#stays">Where you sleep ↓</a><button class="btn btn--line btn--sm" type="button" data-ics>Add all 14 days to my calendar</button><button class="btn btn--line btn--sm" type="button" data-print>Print the plan</button></div>
</div>
</section>`;

const story = `<div class="story">\n${hero}\n${choose}\n${plans.map((p) => p.days.map((d) => dayCard(p, d)).join("\n")).join("\n")}\n${outro}\n</div>`;

const BIG = ["no", "one", "two", "three", "four", "five", "six"][plans[0].spec.splurgeCount] || String(plans[0].spec.splurgeCount);

// ── sheets ───────────────────────────────────────────────────────────────
function stayCard(s) {
  const [label, cls] = ROLE[s.role];
  return `<article class="stay${s.role === "pick" || s.role === "villa" ? " is-pick" : ""}" id="stay-${s.id}">
<img src="${img(s.img, 700)}" alt="" loading="lazy" decoding="async"><span class="ribbon${cls}">${label}</span><div class="pbadges pbadges--over">${stayBadges(s)}</div>
<div class="stay-b">
<h4>${h(s.name)}</h4>
<div class="where">${h(s.area)}</div>
<div class="price">$${[...new Set(s.price)].join("–")} <small>a night · ${h(s.priceFor)}</small></div>
<div class="rate">${h(s.rating)}</div>
<div class="feats">${s.feats.map((f) => `<span${/infinity pool|private (heated )?pool/i.test(f) ? ' class="hl"' : ""}>${h(f)}</span>`).join("")}</div>
<p>${h(s.desc)}</p>
<p><b>Why:</b> ${h(s.why)}</p>
<div class="lug">🧳 ${h(s.lug)}</div>
<p class="muted">Watch out: ${h(s.watch)}</p>
<div class="acts"><button class="btn btn--ink btn--sm" type="button" data-show="${s.id}">Show on the map</button><a class="btn btn--line btn--sm" href="${h(s.url)}" target="_blank" rel="noopener">Check rates ↗</a></div>
</div>
</article>`;
}
const nightsLine = (r) => plans.map((p) => { const l = p.legs.find((x) => x.region === r.id); return `<span class="only-${p.id} plan-note" style="--c:${p.color}">${l ? `${l.nights} nights at ${h(stays[l.stay].short)}` : `Not on the ${h(p.short)} route`}</span>`; }).join("");
const regionHead = (r) => `<div class="region-head"><h3>${h(r.name)}</h3><span>${h(r.tagline)}</span>${nightsLine(r)}</div>`;

const staysSheet = `<section class="sheet" id="stays">
<header><p class="eyebrow">Where you sleep</p><h2>${h(T_.staysTitle || "Thirteen nights, chosen around three suitcases")}</h2>
<p>${h(T_.stays || "Every stay here has a car to the door and people to carry bags. Prices are per night for two in 2026 money; June 2027 rates are only now being published. Photos are illustrative, not of the property.")}</p></header>
${trip.regions.map((r) => `${regionHead(r)}
<div class="banner"><img src="${img(r.img, 1400)}" alt="" loading="lazy" decoding="async"><blockquote>“${h(r.quote.text)}”<cite>${h(r.quote.source)}</cite></blockquote></div>
<div class="grid g2" style="margin-bottom:18px"><div class="panel panel--sand"><p>${h(r.intro)}</p></div><div class="panel panel--sand"><p><b>${h(MONTH.split(" ")[0])} weather.</b> ${h(r.weather)}</p></div></div>
<div class="grid g3">${trip.stays.filter((s) => s.region === r.id).map(stayCard).join("\n")}</div>`).join("\n")}
</section>`;

const placeCard = (p) => `<article class="place" id="place-${p.id}">
<div class="place-img"><img src="${img(p.img, 900)}" alt="" loading="lazy" decoding="async"><div class="pbadges pbadges--over">${useBadges(p, "activity")}</div></div>
<div class="place-b"><h4>${h(p.name)}</h4><p class="vibe">${h(p.vibe)}</p><p>${h(p.desc)}</p>
<div class="meta">${driveChips(p)}<span class="chip">${h(p.cost)}</span><span class="chip">Best: ${h(p.best)}</span><span class="chip">${h(p.dur)}</span></div>
<p class="muted" style="margin-top:8px">${h(p.tip)} Booking: ${h(p.book)}.</p>
<div class="meta"><span class="chip"><button type="button" data-show="${p.id}" style="color:var(--clay);font-weight:600">Show on the map</button></span><span class="chip"><a href="${mapsUrl(p.maps + " " + PLACE)}" target="_blank" rel="noopener">Google Maps ↗</a></span></div>
</div></article>`;
const placesSheet = `<section class="sheet" id="places">
<header><p class="eyebrow">What you do</p><h2>Days out, and gentle things for the days in</h2>
<p>${h(T_.places || "The rule I held to: nothing more than about an hour from your bed, never two days out in a row, and a rest day after every move.")} ${h(trip.driveNote)}</p></header>
${trip.regions.map((r) => {
  const social = trip.social.filter((x) => x.region === r.id);
  return `${regionHead(r)}<div class="grid g2">${trip.places.filter((p) => p.region === r.id).map(placeCard).join("\n")}</div>${social.length ? `<details class="social"><summary>See it first: ${social.length} ${h(T_.socialNoun || "short videos")} from ${h(r.name)}</summary><ul style="margin:10px 0 0 18px">${social.map((x) => `<li><a href="${h(x.url)}" target="_blank" rel="noopener">${h(x.label)}</a> · ${h(x.by)} on ${h(x.platform || "TikTok")}</li>`).join("")}</ul></details>` : ""}`;
}).join("\n")}
</section>`;

const eatCard = (e) => `<article class="eat" id="eat-${e.id}"><h4>${h(e.name)}<span>${TIER[e.tier]} · $${h(e.usd)}</span></h4><div class="pbadges">${useBadges(e, "dinner")}</div><p>${h(e.sig)}.</p><p class="muted">${h(e.note)}</p><div class="meta">${driveChips(e)}<span class="chip"><a href="${mapsUrl(e.name + " " + PLACE)}" target="_blank" rel="noopener">Map ↗</a></span></div></article>`;
const eatSheet = `<section class="sheet" id="eat">
<header><p class="eyebrow">Where you eat</p><h2>${h(T_.eatTitle || "Mostly warungs")}, ${BIG} big nights</h2>
<p>${T_.eatNote ? h(T_.eatNote) : `Prices are per person. Most dinners cost less than a coffee and cake at home; the ${BIG} big nights are where the food budget goes.`}</p></header>
${trip.regions.map((r) => `${regionHead(r)}<div class="grid g3">${trip.eats.filter((e) => e.region === r.id && !e.hidden).map(eatCard).join("\n")}</div>`).join("\n")}
</section>`;

const check = (k, g, text, note) => `<li><label class="check"><input type="checkbox" data-k="${h(k)}" data-g="${g}"><span>${h(text)}${note ? `<small>${h(note)}</small>` : ""}</span></label></li>`;
const multiModal = trip.plans.some((p) => Object.values(p.transfers || {}).some((t) => (t.mode || "car") !== "car"));
const movesTable = (p) => `<div class="tablewrap only-${p.id}"><table class="moves"><thead><tr><th>Day</th><th>Move</th><th>${multiModal ? "Time" : "Driving"}</th><th>${multiModal ? "How" : "Car"}</th></tr></thead><tbody>${p.days.filter((d) => d.status === "transfer").map((d) => `<tr><td><b>${d.n}</b> · ${h(dayShort(d.date))}</td><td>${h(d.from.short || d.from.name)} → ${d.stops.map((s) => h(s.name) + " → ").join("")}${h(d.to.short || d.to.name)}</td><td>${h(d.transfer.mins)}<br><span class="muted">${d.transfer.km.toLocaleString("en")} km</span></td><td>${h(d.transfer.how || "6–7 seat MPV or van")}<br><span class="muted">${h(d.transfer.price)}</span></td></tr>`).join("")}</tbody></table></div>`;
const bagsSheet = `<section class="sheet" id="bags">
<header><p class="eyebrow">Two for her, one for him</p><h2>The three-suitcase plan</h2><p>${h(trip.bags.intro)}</p></header>
<div class="bagrow">${trip.bags.list.map((b) => `<div class="bag"><div class="who">${h(b.who)}</div><h4>${h(b.title)}</h4><ul>${b.items.map(([t, n], i) => check(`bag:${b.id}:${i}`, "bags", t, n)).join("")}</ul></div>`).join("\n")}</div>
<div class="progress" data-progress="bags"><i></i></div><p class="muted" data-progress-label="bags" style="font-size:.8rem">0 packed</p>
<div class="grid g4" style="margin-top:22px">${trip.bags.rules.map(([t, x]) => `<div class="panel"><h3>${h(t)}</h3><p>${h(x)}</p></div>`).join("\n")}</div>
<div class="panel panel--sand" style="margin:18px 0"><p><b>One trick.</b> ${h(trip.bags.cube)}</p></div>
<h3 style="font-size:1.4rem;margin:26px 0 10px">Every time the bags move</h3>
${plans.map(movesTable).join("\n")}
</section>`;

const defaultDays = plans[0].days;
const skyStrip = `<div class="skystrip">${defaultDays.map((d) => { const s = skyOf(d); return `<div class="skyday${s.m.lit < 0.12 ? " dark" : ""}"><small>${DOW[dt(d.date).getUTCDay()].slice(0, 3)}</small><b>${dt(d.date).getUTCDate()}</b>${moonSvg(s.m, 26)}<small>${s.sunrise}<br>${s.sunset}</small>${s.event ? `<span class="ev">${h(s.event.label)}</span>` : ""}</div>`; }).join("")}</div>`;
const readySheet = `<section class="sheet" id="ready">
<header><p class="eyebrow">Before you go</p><h2>Get ready</h2><p>Tick things off as you do them. This page remembers on this device.</p></header>
<div class="progress" data-progress="ready"><i></i></div><p class="muted" data-progress-label="ready" style="font-size:.8rem;margin-bottom:16px">0 done</p>
<div class="grid g3">${trip.ready.checklist.map((g) => `<div class="panel"><h3>${h(g.when)}</h3><ul style="list-style:none;padding:0">${g.items.map(([k, t, n]) => check(`ready:${k}`, "ready", t, n)).join("")}</ul></div>`).join("\n")}</div>
<h3 style="font-size:1.4rem;margin:34px 0 6px">Your fourteen skies</h3>
<p class="muted" style="margin-bottom:12px">${h(T_.sky || "Sunrise, sunset and the moon for each evening, with the Balinese and national calendar. You arrive on a waning moon; it is new on 5 June, so the darkest, starriest nights fall in the middle of the trip.")}</p>
${skyStrip}
<div class="grid g2" style="margin-top:14px">${Object.entries(trip.calendar).map(([date, e]) => `<div class="panel"><h4 style="margin-top:0">${h(dayShort(date))} · ${h(e.label)}</h4><p>${h(e.note)}</p></div>`).join("\n")}</div>
<h3 style="font-size:1.4rem;margin:34px 0 12px">Good to know</h3>
<div class="grid g3">${trip.ready.notes.map(([t, x]) => `<div class="panel"><h3>${h(t)}</h3><p>${h(x)}</p></div>`).join("\n")}</div>
</section>`;

const budgetSheet = `<section class="sheet" id="budget">
<header><p class="eyebrow">What it costs</p><h2>A budget you can play with</h2><p>${h(T_.budget || "Change a stay and the total follows. Everything is for two people, flights not included.")} ${h(trip.fxNote)}</p></header>
<div class="budget">
<div class="panel"><div id="budget-app"></div></div>
<div class="panel panel--ink total"><p class="eyebrow" style="color:var(--marigold)" id="budget-plan"></p><output id="budget-total">–</output><p id="budget-per"></p>
<div class="seg" role="group" aria-label="Currency">${Object.keys(trip.fx).map((c) => `<button type="button" data-cur="${c}">${c}</button>`).join("")}</div>
<div class="bars" id="budget-bars"></div></div>
</div>
</section>`;

const vaultSheet = trip.vault ? `<section class="sheet" id="vault">
<div class="panel panel--ink"><div class="vault">
<div class="lock" aria-hidden="true">🔒</div>
<h2 style="font-size:2rem;margin:6px 0">The vault</h2>
<p>A few things on this trip are meant to be a surprise. They are locked here, encrypted, for one pair of eyes only.</p>
<form id="vault-form" autocomplete="off"><input type="password" name="pass" placeholder="Passphrase" aria-label="Passphrase" required><button class="btn btn--gold" type="submit">Open</button></form>
<p class="err" role="alert"></p>
<div class="vault-open"></div>
</div></div>
</section>` : "";

const footer = `<footer class="end"><h2>${h((trip.footer || {}).title || "Selamat menempuh hidup baru")}</h2><p>${h((trip.footer || {}).sub || "“Congratulations on your new life together.”")}</p>
<p>${h(trip.driveNote)}</p><p>Map: MapLibre, OpenFreeMap and OpenStreetMap contributors; terrain by Mapzen; imagery by Esri. Photos: Unsplash. Roads: OSRM.</p></footer>`;

const body = `${bar}\n<main>\n${story}\n<div class="sheets">\n${staysSheet}\n${placesSheet}\n${eatSheet}\n${bagsSheet}\n${readySheet}\n${budgetSheet}\n${vaultSheet}\n</div>\n</main>\n${footer}`;

// ── trip-data for the runtime and the validator ──────────────────────────
const bearingTo = (a, b) => { const dx = (b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180), dy = b[1] - a[1]; return Math.round(((Math.atan2(dx, dy) * 180) / Math.PI) * 0.45); };
const pt = (x) => [x.lng, x.lat];
const clientDay = (plan, d) => {
  const last = d.n === plan.days.length;
  const onSite = (e) => !e || ((e.drive || {})[d.stayId] || [1, 1])[1] === 0;
  const { pins } = daySteps(plan, d);
  const near = (x) => Math.abs(x.lat - d.stay.lat) + Math.abs(x.lng - d.stay.lng) < 1.2; // day-trip scale, not a train ride away
  const focus = [...(d.activity ? d.tripPoints : [pt(d.stay), ...(onSite(d.dinner) ? [] : [pt(d.dinner)])]), ...(d.status === "transfer" ? [] : pins.filter(near).map(pt))];
  return {
    n: d.n, date: d.date, region: d.region, status: d.status, activityId: d.activityId, dinnerId: d.dinnerId,
    ...((plan.pins || []).some((x) => x.n === d.n && x.afterTransfer) ? { afterTransfer: true } : {}),
    title: d.script.title, where: last ? d.to.name : d.stay.name,
    summary: d.script.flow.map(([t, x]) => `${fill(t, { ...(plan.vars || {}), stay: d.stay.short, mins: d.transfer ? d.transfer.mins : "" })}: ${fill(x, { ...(plan.vars || {}), stay: d.stay.short, mins: d.transfer ? d.transfer.mins : "" })}`).join("\n") + (d.dinner ? `\nDinner: ${d.dinner.name}` : ""),
    stayId: d.stayId, focus, leg: d.legKey || null, trip: d.tripKey || null,
    bearing: d.activity ? bearingTo(pt(d.stay), pt(d.activity)) : d.status === "transfer" ? (d.legMode !== "car" ? 0 : bearingTo(pt(d.from), pt(d.to))) : ((d.n * 37) % 50) - 25,
    // Country-scale hops (flights, trains) read better from almost straight above.
    ...(d.status === "transfer" && d.legMode !== "car" ? { pitch: 12 } : {}),
    activity: d.activity ? { name: d.activity.short || d.activity.name, lng: d.activity.lng, lat: d.activity.lat } : null,
    dinner: d.dinner && !onSite(d.dinner) ? { name: d.dinner.name, lng: d.dinner.lng, lat: d.dinner.lat } : null,
    stops: (d.stops || []).map((s) => ({ name: s.name, lng: s.lng, lat: s.lat })),
    spots: pins.map((x) => ({ n: x.n, name: x.name, lng: x.lng, lat: x.lat })),
  };
};
const usedRoutes = {};
for (const p of plans) for (const d of p.days) for (const k of [d.legKey, d.tripKey]) if (k && trip.routes[k]) usedRoutes[k] = trip.routes[k];
const stayPoints = new Set(trip.stays.map((s) => `${s.lat},${s.lng}`));
const all = [...airportList(trip).map(pt), ...trip.stays.map(pt), ...trip.places.map(pt)];
function airportData(a) { return { name: a.name, short: a.short, lng: a.lng, lat: a.lat, img: img(a.img, 500), blurb: a.blurb, maps: mapsUrl(a.name), kicker: a.kicker || "Arrive and depart" }; }
const data = {
  tripSlug: trip.slug, seed: trip.seed, title: trip.title, datesLong: trip.datesLong, startDate: trip.startDate, endDate: trip.endDate,
  heroImg: img(trip.heroImg, 1200), splurgeCount: plans[0].spec.splurgeCount,
  // Validator view of the default plan
  regions: trip.regions.map((r) => ({ id: r.id, name: r.name })),
  regionHotel: plans[0].spec.hotels, activities: {}, restaurants: {},
  days: plans[0].days.map((d) => ({ n: d.n, date: d.date, region: d.region, status: d.status, activityId: d.activityId, dinnerId: d.dinnerId, restSuggestion: d.restSuggestion, ...((plans[0].pins || []).some((x) => x.n === d.n && x.afterTransfer) ? { afterTransfer: true } : {}) })),
  // Runtime
  airport: airportData(airportList(trip)[0]),
  ...(trip.airports ? { airports: Object.fromEntries(trip.airports.map((a) => [a.id, airportData(a)])) } : {}),
  ...(trip.place ? { place: PLACE, here: trip.here, introCenter: trip.introCenter, driveCapMinutes: cap } : {}),
  bounds: [[Math.min(...all.map((p) => p[0])), Math.min(...all.map((p) => p[1]))], [Math.max(...all.map((p) => p[0])), Math.max(...all.map((p) => p[1]))]],
  stays: Object.fromEntries(trip.stays.map((s) => [s.id, { name: s.name, short: s.short, lng: s.lng, lat: s.lat, kind: s.kind, img: img(s.img, 500), blurb: `$${s.price[0]}–${s.price[1]} a night. ${s.why}`, maps: mapsUrl(s.name + " " + PLACE), anchor: `stay-${s.id}`, kicker: `${ROLE[s.role][0]} · ${regions[s.region].name}` }])),
  pois: [
    ...trip.places.map((p) => ({ id: p.id, kind: "do", name: p.short || p.name, lng: p.lng, lat: p.lat, img: img(p.img, 500), blurb: p.vibe, maps: mapsUrl(p.maps + " " + PLACE), anchor: `place-${p.id}`, kicker: p.gentle ? "Gentle idea" : "Day out" })),
    ...trip.eats.filter((e) => !e.hidden && !stayPoints.has(`${e.lat},${e.lng}`)).map((e) => ({ id: e.id, kind: "eat", name: e.name, lng: e.lng, lat: e.lat, img: "", blurb: `${e.sig}. About $${e.usd} each.`, maps: mapsUrl(e.name + " " + PLACE), anchor: `eat-${e.id}`, kicker: `${TIER[e.tier]} · food` })),
  ],
  routes: usedRoutes,
  plans: plans.map((p) => ({ id: p.id, label: p.label, color: p.color, letter: p.letter, splurgeCount: p.spec.splurgeCount, regionHotel: p.spec.hotels, stayIds: p.legs.map((l) => l.stay), ...(trip.airports ? { arrive: p.arrive, depart: p.depart } : {}), days: p.days.map((d) => clientDay(p, d)) })),
  fx: trip.fx, budget: trip.budget, vault: trip.vault,
};
// Activities and restaurants for every region and every plan's hotel, drive as midpoints (what the rules are checked against)
for (const r of trip.regions) {
  data.activities[r.id] = trip.places.filter((p) => p.region === r.id && !p.gentle).map((p) => ({ id: p.id, name: p.name, score: p.score, drive: Object.fromEntries(Object.entries(p.drive || {}).map(([k, v]) => [k, driveMid(v)])) }));
  data.restaurants[r.id] = trip.eats.filter((e) => e.region === r.id).map((e) => ({ id: e.id, name: e.name, tier: e.tier }));
}

// ── assemble ─────────────────────────────────────────────────────────────
const tpl = readFileSync(join(ROOT, "templates/atlas/page.html"), "utf8");
const css = readFileSync(join(ROOT, "templates/atlas/style.css"), "utf8");
const js = readFileSync(join(ROOT, "templates/atlas/app.js"), "utf8");
const json = JSON.stringify(data).replace(/</g, "\\u003c");
const parts = {
  TITLE: h(`${trip.title} · A honeymoon atlas, ${MONTH}`),
  DESCRIPTION: h(`${trip.datesLong}. ${T_.description || `${SINGLE ? "One route" : "Two plans"}, every day mapped, three suitcases accounted for.`}`),
  OG_IMAGE: img(trip.heroImg, 1200), DEFAULT_PLAN: plans[0].id, CSS: css + "\n/* Plans (generated) */\n" + planCss, BODY: body, TRIP_DATA_JSON: json, JS: js,
};
// Single pass so that text inside the content can never be mistaken for a placeholder.
const html = tpl.replace(/\{\{([A-Z_]+)\}\}/g, (m, k) => (k in parts ? parts[k] : m));
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, html);
console.error(`rendered ${out} (${(html.length / 1024).toFixed(0)} KB, ${plans.length} plans, ${plans[0].days.length} days)`);
