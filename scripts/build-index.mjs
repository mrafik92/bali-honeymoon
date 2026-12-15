#!/usr/bin/env node
// Generates the root index.html.
// If site.json names a "home" trip, the root page IS that trip's page (no listing).
// Otherwise it is a listing of all trips/*/ subfolders.
// Reads `#trip-data` JSON when present, falls back to scraping <title> + hero <img>.
// Sorts by startDate ascending; falls back to folder name when startDate is missing.

import { readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const TRIPS_DIR = "trips";
const OUT = "index.html";
const SITE = "site.json";

function homeSlug() {
  if (!existsSync(SITE)) return null;
  const home = JSON.parse(readFileSync(SITE, "utf8")).home;
  if (!home) return null;
  if (!existsSync(join(TRIPS_DIR, home, "index.html"))) {
    console.error(`site.json: home trip "${home}" has no page under ${TRIPS_DIR}/`);
    process.exit(1);
  }
  return home;
}

function extractTripData(html) {
  const m = html.match(/<script id="trip-data"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch { return null; }
}

function extractTitle(html) {
  const m = html.match(/<title>([^<]+)<\/title>/);
  return m ? m[1].replace(/\s+/g, " ").trim() : "";
}

function extractHero(html) {
  // Try img-banner first, then any hero-class image, then any image.
  let m = html.match(/<img[^>]*class="[^"]*img-banner[^"]*"[^>]*src="([^"]+)"/);
  if (m) return m[1];
  m = html.match(/<img[^>]*src="([^"]+)"[^>]*class="[^"]*img-banner[^"]*"/);
  if (m) return m[1];
  m = html.match(/<img[^>]*src="(https:\/\/images\.unsplash\.com\/[^"]+)"/);
  return m ? m[1] : "";
}

function extractHeroH1(html) {
  const m = html.match(/<h1>([^<]+)<\/h1>/);
  return m ? m[1].replace(/&amp;/g, "&").replace(/&mdash;/g, "—").trim() : "";
}

function extractLede(html) {
  const m = html.match(/<p class="lede">([\s\S]*?)<\/p>/);
  return m ? m[1].trim() : "";
}

function collectTrips() {
  if (!existsSync(TRIPS_DIR)) return [];
  return readdirSync(TRIPS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => {
      const slug = d.name;
      const file = join(TRIPS_DIR, slug, "index.html");
      if (!existsSync(file)) return null;
      const html = readFileSync(file, "utf8");
      const td = extractTripData(html);
      return {
        slug,
        title: td?.title || extractHeroH1(html) || extractTitle(html) || slug,
        subtitle: td?.datesLong || "",
        startDate: td?.startDate || "",
        endDate: td?.endDate || "",
        hero: td?.heroImg || extractHero(html),
        lede: extractLede(html),
        plans: td?.plans?.length || 0,
      };
    })
    .filter(Boolean)
    .sort((a, b) => (a.startDate || a.slug).localeCompare(b.startDate || b.slug));
}

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function renderCard(t, i) {
  const place = t.title.split(",")[0];
  const rest = t.title.slice(place.length).replace(/^,\s*/, "");
  return `    <a class="trip" href="trips/${t.slug}/">
      <div class="trip-img">${t.hero ? `<img src="${esc(t.hero)}" alt="" ${i ? 'loading="lazy" ' : ""}decoding="async">` : ""}
        <h2>${esc(place)}${rest ? `<em>${esc(rest)}</em>` : ""}</h2></div>
      <div class="trip-b">
        <p class="when">${esc(t.subtitle)}${t.plans > 1 ? ` · ${t.plans} plans` : ""}</p>
        ${t.lede ? `<p>${t.lede}</p>` : ""}
        <span class="go">Open the ${esc(place)} plan <b>→</b></span>
      </div>
    </a>`;
}

function renderIndex(trips) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Just Married · Choose a honeymoon</title>
<meta name="description" content="${trips.length} honeymoon plans for June 2027. Pick one to open it.">
<meta name="robots" content="noindex">
<meta name="theme-color" content="#0d3b47">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="preconnect" href="https://images.unsplash.com">
<link href="https://fonts.googleapis.com/css2?family=DM+Sans:opsz,wght@9..40,400;9..40,600&family=Fraunces:ital,opsz,wght,SOFT@0,9..144,400..500,0..100;1,9..144,400,0..100&display=swap" rel="stylesheet">
<style>
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
:root{--paper:#fbf6ec;--sea:#0d3b47;--gold:#f3c56f;--lagoon:#7fd0cf;--serif:"Fraunces",Georgia,serif;--sans:"DM Sans",system-ui,-apple-system,sans-serif}
html{background:#071f27}
body{min-height:100vh;font-family:var(--sans);color:var(--paper);line-height:1.55;background:radial-gradient(140% 60% at 50% 0%,#164a57 0%,#0d3b47 50%,#071f27 100%) no-repeat;padding:clamp(40px,8vh,90px) clamp(16px,4vw,40px) 60px}
.wrap{max-width:1100px;margin:0 auto}
header{text-align:center;margin-bottom:clamp(28px,5vh,52px)}
.eyebrow{font-size:.76rem;letter-spacing:.2em;text-transform:uppercase;font-weight:600;color:var(--lagoon)}
h1{font-family:var(--serif);font-weight:400;font-size:clamp(2.8rem,9vw,5.4rem);line-height:1;letter-spacing:-.03em;margin:12px 0 14px;font-variation-settings:"SOFT" 100,"opsz" 144}
h1 em{font-style:italic;color:var(--gold)}
header p.sub{color:rgba(251,246,236,.8);max-width:520px;margin:0 auto;font-size:1.02rem}
.grid{display:grid;gap:22px;grid-template-columns:repeat(auto-fit,minmax(min(100%,420px),1fr))}
.trip{display:flex;flex-direction:column;text-decoration:none;color:#10201c;background:var(--paper);border-radius:22px;overflow:hidden;box-shadow:0 20px 50px rgba(0,0,0,.35);transition:transform .2s,box-shadow .2s}
.trip:hover{transform:translateY(-4px);box-shadow:0 26px 60px rgba(0,0,0,.45)}
.trip-img{position:relative;aspect-ratio:16/10;background:#163f4a}
.trip-img img{width:100%;height:100%;object-fit:cover;display:block}
.trip-img h2{position:absolute;left:0;right:0;bottom:0;padding:60px 22px 18px;color:#fff;font:400 clamp(2.2rem,6vw,3rem)/1 var(--serif);letter-spacing:-.02em;background:linear-gradient(180deg,transparent,rgba(4,22,28,.78))}
.trip-img h2 em{display:block;font-style:italic;font-size:.55em;color:var(--gold);margin-top:6px;letter-spacing:0}
.trip-b{padding:18px 22px 22px;display:flex;flex-direction:column;gap:10px;flex:1}
.when{font-size:.74rem;letter-spacing:.14em;text-transform:uppercase;font-weight:600;color:#c5603a}
.trip-b p{font-size:.95rem;color:#33423b}
.go{margin-top:auto;align-self:flex-start;display:inline-flex;gap:8px;padding:11px 18px;border-radius:999px;background:#17352d;color:var(--paper);font-weight:600;font-size:.9rem}
.trip:hover .go b{transform:translateX(3px)}
.go b{transition:transform .2s}
footer{text-align:center;margin-top:48px;color:rgba(251,246,236,.55);font:italic 1rem var(--serif)}
</style>
</head>
<body>
<div class="wrap">
  <header>
    <p class="eyebrow">Just married · June 2027</p>
    <h1>Where shall we <em>go?</em></h1>
    <p class="sub">${trips.length === 2 ? "Two" : trips.length} complete honeymoons, every day mapped and every suitcase accounted for. Pick one to open it; you can always come back here.</p>
  </header>
  <div class="grid">
${trips.map(renderCard).join("\n")}
  </div>
  <footer>Made with love for the two of you</footer>
</div>
</body>
</html>
`;
}

// site.json "show" limits the chooser to those trips, in that order; other pages stay online at their own address.
const show = existsSync(SITE) ? JSON.parse(readFileSync(SITE, "utf8")).show : null;
const found = collectTrips();
const trips = Array.isArray(show) ? show.map((s) => found.find((t) => t.slug === s)).filter(Boolean) : found;
if (trips.length === 0) {
  console.error("no trips found under trips/*/index.html");
  process.exit(1);
}
const home = homeSlug();
if (home) {
  // Trip pages are self-contained, so the same file works at the site root.
  writeFileSync(OUT, readFileSync(join(TRIPS_DIR, home, "index.html")));
  console.error(`wrote ${OUT} as the home trip: ${home}`);
} else {
  writeFileSync(OUT, renderIndex(trips));
  console.error(`wrote ${OUT} with ${trips.length} trip(s): ${trips.map((t) => t.slug).join(", ")}`);
}
