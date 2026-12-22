// Atlas runtime — inlined into every rendered trip page. Plain ES2020, no build step.
// The page works without it (all content is server-rendered); this adds the
// living map, the scroll-driven journey, the plan switch, budget, checklists,
// calendar export and the vault.
(function () {
  "use strict";
  const T = JSON.parse(document.getElementById("trip-data").textContent);
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const store = {
    get(k, d) { try { const v = localStorage.getItem("atlas:" + T.tripSlug + ":" + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem("atlas:" + T.tripSlug + ":" + k, JSON.stringify(v)); } catch { /* private mode */ } },
  };
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const isWide = () => innerWidth >= 900;
  // Phones and tablets get a lighter map: no 3D terrain mesh and a capped pixel ratio.
  const LITE = !isWide() || matchMedia("(pointer: coarse)").matches;
  const planById = (id) => T.plans.find((p) => p.id === id) || T.plans[0];
  const qsPlan = new URLSearchParams(location.search).get("plan");
  let plan = planById(qsPlan || store.get("plan", T.plans[0].id));
  let currentDay = 0;      // 0 = before day 1
  let currentCh = "intro";
  let map = null, mapReady = false;
  const markers = { stays: {}, air: null, airs: {}, bags: null };
  const PLACE = T.place || "Bali";
  // One airport, or one per plan end (T.airports + plan.arrive / plan.depart)
  const airportFor = (id) => (T.airports && id && T.airports[id]) || T.airport;

  function toast(msg) {
    const t = $(".toast"); if (!t) return;
    t.textContent = msg; t.classList.add("is-on");
    clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("is-on"), 2200);
  }

  // ── polyline (precision 5) ────────────────────────────────────────────
  function decode(str) {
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
  const routeCache = {};
  const route = (key) => (key && T.routes[key] ? routeCache[key] || (routeCache[key] = decode(T.routes[key])) : null);
  const line = (coords, props = {}) => ({ type: "Feature", properties: props, geometry: { type: "LineString", coordinates: coords } });
  const fc = (features) => ({ type: "FeatureCollection", features });

  // ── map ────────────────────────────────────────────────────────────────
  function mapStyle() {
    const font = ["Noto Sans Regular"], italic = ["Noto Sans Italic"];
    const dem = { type: "raster-dem", tiles: ["https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{z}/{x}/{y}.png"], encoding: "terrarium", tileSize: 256, maxzoom: 12, attribution: "Terrain: Mapzen, AWS Open Data" };
    const road = (id, classes, minzoom, w0, w1, color) => ({ id, type: "line", source: "omt", "source-layer": "transportation", minzoom, filter: ["in", ["get", "class"], ["literal", classes]], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": color, "line-width": ["interpolate", ["linear"], ["zoom"], minzoom, w0, 15, w1] } });
    return {
      version: 8,
      projection: { type: "globe" },
      glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
      sky: { "sky-color": "#7cc4dd", "sky-horizon-blend": 0.5, "horizon-color": "#f7dcc0", "horizon-fog-blend": 0.6, "fog-color": "#f3e6d0", "fog-ground-blend": 0.3, "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 0, 1, 5, 1, 7.5, 0] },
      sources: {
        omt: { type: "vector", url: "https://tiles.openfreemap.org/planet", attribution: '<a href="https://openfreemap.org">OpenFreeMap</a> © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' },
        dem, dem2: { ...dem },
        sat: { type: "raster", tiles: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"], tileSize: 256, maxzoom: 18, attribution: "Imagery © Esri, Maxar, Earthstar Geographics" },
      },
      layers: [
        { id: "land", type: "background", paint: { "background-color": "#ebe0c7" } },
        { id: "lc-farm", type: "fill", source: "omt", "source-layer": "landcover", filter: ["==", ["get", "class"], "farmland"], paint: { "fill-color": "#dfe6bb", "fill-opacity": 0.9 } },
        { id: "lc-grass", type: "fill", source: "omt", "source-layer": "landcover", filter: ["==", ["get", "class"], "grass"], paint: { "fill-color": "#d0deae" } },
        { id: "lc-wood", type: "fill", source: "omt", "source-layer": "landcover", filter: ["==", ["get", "class"], "wood"], paint: { "fill-color": "#a9c692", "fill-opacity": 0.95 } },
        { id: "lc-sand", type: "fill", source: "omt", "source-layer": "landcover", filter: ["==", ["get", "class"], "sand"], paint: { "fill-color": "#f4e3b0" } },
        { id: "sat", type: "raster", source: "sat", layout: { visibility: "none" }, paint: { "raster-saturation": 0.1, "raster-contrast": 0.05 } },
        { id: "water", type: "fill", source: "omt", "source-layer": "water", paint: { "fill-color": "#0d3b47" } },
        { id: "river", type: "line", source: "omt", "source-layer": "waterway", minzoom: 9.5, paint: { "line-color": "#3f8a94", "line-width": 0.7, "line-opacity": 0.6 } },
        { id: "hills", type: "hillshade", source: "dem2", paint: { "hillshade-shadow-color": "#34483a", "hillshade-highlight-color": "#fff9e8", "hillshade-accent-color": "#2c4435", "hillshade-exaggeration": 0.5 } },
        road("rd-minor", ["tertiary", "minor"], 11.5, 0.3, 2.2, "rgba(255,250,240,0.75)"),
        road("rd-sec", ["secondary"], 9.5, 0.4, 3.2, "rgba(255,250,240,0.85)"),
        road("rd-main", ["motorway", "trunk", "primary"], 7, 0.6, 4.5, "#fffaf0"),
        { id: "peaks", type: "symbol", source: "omt", "source-layer": "mountain_peak", minzoom: 8, filter: [">", ["coalesce", ["get", "ele"], 0], 1500], layout: { "text-field": ["concat", "▲ ", ["coalesce", ["get", "name:en"], ["get", "name"]], "\n", ["to-string", ["get", "ele"]], " m"], "text-font": italic, "text-size": 11.5, "text-offset": [0, 0.2] }, paint: { "text-color": "#4d3f2f", "text-halo-color": "rgba(243,234,214,0.9)", "text-halo-width": 1.4 } },
        { id: "sea-names", type: "symbol", source: "omt", "source-layer": "water_name", minzoom: 4.5, filter: ["in", ["get", "class"], ["literal", ["ocean", "sea"]]], layout: { "text-field": ["coalesce", ["get", "name:en"], ["get", "name"]], "text-font": italic, "text-size": 13, "text-letter-spacing": 0.25 }, paint: { "text-color": "#8cc7cc", "text-halo-color": "rgba(13,59,71,0.6)", "text-halo-width": 1 } },
        { id: "towns", type: "symbol", source: "omt", "source-layer": "place", minzoom: 6.5, filter: ["in", ["get", "class"], ["literal", ["city", "town"]]], layout: { "text-field": ["coalesce", ["get", "name:en"], ["get", "name"]], "text-font": font, "text-size": ["interpolate", ["linear"], ["zoom"], 7, 10, 12, 14], "text-letter-spacing": 0.06, "text-transform": "uppercase", "text-padding": 6 }, paint: { "text-color": "#33423b", "text-halo-color": "rgba(243,234,214,0.92)", "text-halo-width": 1.5 } },
        { id: "villages", type: "symbol", source: "omt", "source-layer": "place", minzoom: 11, filter: ["==", ["get", "class"], "village"], layout: { "text-field": ["coalesce", ["get", "name:en"], ["get", "name"]], "text-font": font, "text-size": 11 }, paint: { "text-color": "#4c5b53", "text-halo-color": "rgba(243,234,214,0.9)", "text-halo-width": 1.2 } },
      ],
    };
  }

  function pinEl(cls, icon, label) {
    const el = document.createElement("button");
    el.type = "button"; el.className = "pin " + cls;
    el.innerHTML = `<i>${icon}</i><span>${label}</span>`;
    return el;
  }
  function popupHtml(p) {
    return `<div class="pop">${p.img ? `<img src="${p.img}" alt="" loading="lazy">` : ""}<div class="pop-b">
      <div class="eyebrow">${p.kicker || ""}</div><h4>${p.name}</h4><p>${p.blurb || ""}</p>
      <div class="row">${p.anchor ? `<a href="#${p.anchor}" data-leave-explore>Details ↓</a>` : ""}<a href="${p.maps}" target="_blank" rel="noopener">Google Maps ↗</a></div></div></div>`;
  }
  let popup = null;
  function openPopup(lngLat, p) {
    if (!mapReady) return;
    if (popup) popup.remove();
    popup = new maplibregl.Popup({ offset: 18, maxWidth: "280px", closeButton: true }).setLngLat(lngLat).setHTML(popupHtml(p)).addTo(map);
  }

  function camPadding() {
    if (document.body.classList.contains("explore")) return { top: 110, bottom: 60, left: 40, right: 40 };
    return isWide() ? { top: 90, bottom: 110, left: Math.min(innerWidth * 0.045, 70) + 500, right: 60 } : { top: 76, bottom: Math.round(innerHeight * 0.46), left: 24, right: 24 }; // phones: the map window above the card
  }
  function flyToCoords(coords, opts = {}) {
    if (!mapReady || !coords || !coords.length) return;
    const padding = camPadding();
    let cam;
    if (coords.length === 1) cam = { center: coords[0], zoom: opts.zoom || 12.4 };
    else {
      const b = coords.reduce((bb, c) => bb.extend(c), new maplibregl.LngLatBounds(coords[0], coords[0]));
      // cameraForBounds adds its padding to whatever padding the map already has (the
      // intro view pads the globe to one side), so measure against a clean map.
      let c = null;
      const had = map.getPadding();
      try { map.setPadding(noPad); c = map.cameraForBounds(b, { padding, maxZoom: opts.maxZoom || 12.6, bearing: opts.bearing ?? 0 }); } catch { c = null; }
      map.setPadding(had);
      cam = c ? { center: c.center, zoom: c.zoom - (opts.margin ?? 0.35) } : { center: coords[0], zoom: 11 };
    }
    const move = { ...cam, pitch: opts.pitch ?? 56, bearing: opts.bearing ?? 0, padding: noPad, essential: true };
    if (reduceMotion) map.jumpTo(move); else map.flyTo({ ...move, duration: opts.duration || 2600, curve: 1.35 });
  }

  function planFeatures(upTo) {
    const all = [], done = [];
    for (const d of plan.days) {
      const r = route(d.leg); if (!r) continue;
      all.push(line(r, { n: d.n }));
      if (d.n <= upTo) done.push(line(r, { n: d.n }));
    }
    return { all: fc(all), done: fc(done) };
  }
  function setSource(id, data) { const s = mapReady && map.getSource(id); if (s) s.setData(data); }

  function refreshMapForPlan() {
    if (mapReady && map.getLayer("spots-disc")) map.setPaintProperty("spots-disc", "circle-color", plan.color || "#c5603a");
    if (!mapReady) return;
    const f = planFeatures(currentDay);
    setSource("route-all", f.all); setSource("route-done", f.done);
    if (map.getLayer("route-line")) map.setPaintProperty("route-line", "line-color", plan.color || "#c5603a");
    const inPlan = new Set(plan.stayIds);
    const explore = document.body.classList.contains("explore");
    for (const [id, m] of Object.entries(markers.stays)) {
      const el = m.getElement();
      const primary = inPlan.has(id);
      el.classList.toggle("pin--alt", !primary);
      el.classList.toggle("is-off", !primary && !explore);
      el.style.zIndex = primary ? 3 : 1;
    }
    if (T.airports) for (const [id, m] of Object.entries(markers.airs)) m.getElement().classList.toggle("is-off", !explore && id !== plan.arrive && id !== plan.depart);
  }

  let bagAnim = 0;
  function moveBags(day) {
    if (!mapReady || !markers.bags) return;
    cancelAnimationFrame(bagAnim);
    const el = markers.bags.getElement();
    el.classList.toggle("is-off", !day);
    if (!day) return;
    const r = route(day.leg);
    if (day.status === "transfer" && r && !reduceMotion) {
      const t0 = performance.now(), dur = 3600;
      const step = (now) => {
        const t = Math.min(1, (now - t0) / dur), e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
        const f = e * (r.length - 1), i = Math.floor(f), a = r[i], b = r[Math.min(i + 1, r.length - 1)], k = f - i;
        markers.bags.setLngLat([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]);
        if (t < 1) bagAnim = requestAnimationFrame(step);
      };
      bagAnim = requestAnimationFrame(step);
    } else {
      const s = T.stays[day.stayId];
      const at = day.n === plan.days.length ? airportFor(plan.depart) : s;
      if (at) markers.bags.setLngLat([at.lng, at.lat]);
    }
  }

  function showDayOnMap(day) {
    if (!mapReady) return;
    const f = planFeatures(day ? day.n : 0);
    setSource("route-done", f.done);
    const today = [], trip = [], spots = [];
    if (day) {
      // The day's numbered stops, as on the card's timeline. A dot that sits under a number is left out.
      for (const s of day.spots || []) spots.push({ type: "Feature", properties: { n: String(s.n), name: s.name }, geometry: { type: "Point", coordinates: [s.lng, s.lat] } });
      const taken = (lng, lat) => (day.spots || []).some((s) => Math.abs(s.lng - lng) + Math.abs(s.lat - lat) < 0.002);
      if (day.activity && !taken(day.activity.lng, day.activity.lat)) today.push({ type: "Feature", properties: { kind: "do", name: day.activity.name }, geometry: { type: "Point", coordinates: [day.activity.lng, day.activity.lat] } });
      if (day.dinner && day.dinner.lng && !taken(day.dinner.lng, day.dinner.lat)) today.push({ type: "Feature", properties: { kind: "eat", name: day.dinner.name }, geometry: { type: "Point", coordinates: [day.dinner.lng, day.dinner.lat] } });
      for (const s of day.stops || []) if (!taken(s.lng, s.lat)) today.push({ type: "Feature", properties: { kind: "stop", name: s.name }, geometry: { type: "Point", coordinates: [s.lng, s.lat] } });
      const tr = route(day.trip); if (tr) trip.push(line(tr));
    }
    setSource("today", fc(today)); setSource("route-trip", fc(trip)); setSource("spots", fc(spots));
    for (const [id, m] of Object.entries(markers.stays)) m.getElement().classList.toggle("is-here", !!day && day.stayId === id);
    moveBags(day);
  }

  const noPad = { top: 0, bottom: 0, left: 0, right: 0 };
  // On phones the globe sits in the space under the hero text, a little behind the buttons.
  function heroTop() {
    const h = document.querySelector(".hero");
    const bottom = h ? h.offsetTop + h.offsetHeight : innerHeight * 0.62;
    return Math.round(Math.max(innerHeight * 0.4, Math.min(innerHeight * 0.66, bottom - 60)));
  }
  function introCam() {
    const wide = isWide();
    return { center: T.introCenter || [T.airport.lng + 4, -6], zoom: wide ? Math.min(2.9, Math.log2(innerHeight / 205)) : Math.log2(innerWidth / 142), pitch: 0, bearing: 0,
      padding: wide ? { top: 40, bottom: 0, left: Math.round(innerWidth * 0.44), right: 0 } : { top: heroTop(), bottom: 0, left: 0, right: 0 } };
  }
  function focusChapter(ch, day) {
    if (!mapReady || document.body.classList.contains("explore")) return;
    if (ch === "intro") {
      const move = introCam();
      reduceMotion ? map.jumpTo(move) : map.flyTo({ ...move, duration: 2600 });
      showDayOnMap(null);
    } else if (ch === "choose" || ch === "outro") {
      showDayOnMap(ch === "outro" ? plan.days[plan.days.length - 1] : null);
      if (ch === "choose") setSource("route-done", planFeatures(99).done);
      flyToCoords(T.bounds, LITE ? { pitch: 18, bearing: 0, maxZoom: 9.6, margin: 0.05, duration: 3000 } : { pitch: 42, bearing: ch === "outro" ? 18 : -12, maxZoom: 9.6, duration: 3400 });
    } else if (day) {
      showDayOnMap(day);
      const r = route(day.leg);
      const coords = day.status === "transfer" && r ? r : day.focus;
      flyToCoords(coords, { bearing: day.bearing, pitch: day.pitch ?? (day.status === "transfer" ? 48 : 60), maxZoom: day.status === "rest" ? 12.8 : 12.2, zoom: 12.8 });
    }
  }

  function initMap() {
    if (!window.maplibregl) { document.body.classList.add("no-map"); return; }
    try {
      map = new maplibregl.Map({
        container: "map", style: mapStyle(), center: introCam().center, zoom: introCam().zoom,
        pitch: 0, maxPitch: 75, attributionControl: { compact: true }, pixelRatio: Math.min(devicePixelRatio || 1, LITE ? 1.5 : 2), scrollZoom: false, dragRotate: true, cooperativeGestures: false,
      });
    } catch (e) { document.body.classList.add("no-map"); return; }
    if (!isWide() || matchMedia("(pointer: coarse)").matches) { map.dragPan.disable(); map.touchZoomRotate.disable(); }
    map.jumpTo(introCam());
    map.on("error", () => { /* tile hiccups are not fatal */ });
    map.on("load", () => {
      mapReady = true;
      if (!LITE) try { map.setTerrain({ source: "dem", exaggeration: 1.45 }); } catch { /* flat is fine */ }
      const empty = fc([]);
      for (const id of ["route-all", "route-done", "route-trip", "today", "pois", "spots"]) map.addSource(id, { type: "geojson", data: empty });
      map.addLayer({ id: "route-ghost", type: "line", source: "route-all", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#ffffff", "line-width": 2.2, "line-opacity": 0.7, "line-dasharray": [0.6, 2.2] } });
      map.addLayer({ id: "route-glow", type: "line", source: "route-done", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#e6a23c", "line-width": 11, "line-opacity": 0.32, "line-blur": 5 } });
      map.addLayer({ id: "route-line", type: "line", source: "route-done", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": plan.color || "#c5603a", "line-width": 3.6 } });
      map.addLayer({ id: "route-trip-line", type: "line", source: "route-trip", layout: { "line-cap": "round" }, paint: { "line-color": "#17352d", "line-width": 2.6, "line-dasharray": [1.4, 1.6], "line-opacity": 0.9 } });
      const dot = (id, source, filter, color, r) => map.addLayer({ id, type: "circle", source, filter, paint: { "circle-radius": r, "circle-color": color, "circle-stroke-color": "#fff", "circle-stroke-width": 2 } });
      const label = (id, source, filter, size) => map.addLayer({ id, type: "symbol", source, filter, layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Bold"], "text-size": size, "text-offset": [0, 1.1], "text-anchor": "top", "text-max-width": 9, "text-optional": true }, paint: { "text-color": "#10201c", "text-halo-color": "rgba(251,246,236,0.95)", "text-halo-width": 1.6 } });
      dot("pois-do", "pois", ["==", ["get", "kind"], "do"], "#2f6b52", 6);
      dot("pois-eat", "pois", ["==", ["get", "kind"], "eat"], "#e6a23c", 5);
      label("pois-label", "pois", ["has", "name"], 11);
      for (const l of ["pois-do", "pois-eat", "pois-label"]) map.setLayoutProperty(l, "visibility", "none");
      dot("today-do", "today", ["==", ["get", "kind"], "do"], "#2f6b52", 8);
      dot("today-eat", "today", ["==", ["get", "kind"], "eat"], "#e6a23c", 6.5);
      dot("today-stop", "today", ["==", ["get", "kind"], "stop"], "#0d3b47", 6);
      label("today-label", "today", ["has", "name"], 12.5);
      // Numbered stops of the day: a plan-coloured disc with its number, the name beside it.
      map.addLayer({ id: "spots-disc", type: "circle", source: "spots", paint: { "circle-radius": 11, "circle-color": plan.color || "#c5603a", "circle-stroke-color": "#fff", "circle-stroke-width": 2.5 } });
      map.addLayer({ id: "spots-n", type: "symbol", source: "spots", layout: { "text-field": ["get", "n"], "text-font": ["Noto Sans Bold"], "text-size": 12, "text-allow-overlap": true, "text-ignore-placement": true }, paint: { "text-color": "#fff" } });
      map.addLayer({ id: "spots-label", type: "symbol", source: "spots", layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Bold"], "text-size": 12, "text-offset": [1.2, 0], "text-anchor": "left", "text-max-width": 10, "text-optional": true }, paint: { "text-color": "#10201c", "text-halo-color": "rgba(251,246,236,0.95)", "text-halo-width": 1.6 } });
      map.getSource("pois").setData(fc(T.pois.map((p, i) => ({ type: "Feature", properties: { kind: p.kind, name: p.name, i }, geometry: { type: "Point", coordinates: [p.lng, p.lat] } }))));
      for (const l of ["pois-do", "pois-eat"]) {
        map.on("click", l, (e) => { const p = T.pois[e.features[0].properties.i]; openPopup([p.lng, p.lat], p); });
        map.on("mouseenter", l, () => (map.getCanvas().style.cursor = "pointer"));
        map.on("mouseleave", l, () => (map.getCanvas().style.cursor = ""));
      }
      // Airport + stays + the travelling suitcases
      for (const [id, a] of Object.entries(T.airports || { main: T.airport })) {
        const air = pinEl("pin--air", "✈", a.short);
        air.addEventListener("click", () => openPopup([a.lng, a.lat], a));
        markers.airs[id] = new maplibregl.Marker({ element: air, anchor: "left", offset: [-14, 0] }).setLngLat([a.lng, a.lat]).addTo(map);
        markers.air = markers.air || markers.airs[id];
      }
      for (const [id, s] of Object.entries(T.stays)) {
        const el = pinEl(s.kind === "villa" ? "pin--villa" : "", s.kind === "villa" ? "⌂" : "♥", s.short);
        el.addEventListener("click", () => openPopup([s.lng, s.lat], s));
        markers.stays[id] = new maplibregl.Marker({ element: el, anchor: "left", offset: [-14, 0] }).setLngLat([s.lng, s.lat]).addTo(map);
      }
      const here = document.createElement("div"); here.className = "here"; here.innerHTML = `<i></i><span>${(T.here && T.here.name) || PLACE}</span>`;
      new maplibregl.Marker({ element: here, anchor: "center" }).setLngLat(T.here ? [T.here.lng, T.here.lat] : [115.19, -8.41]).addTo(map);
      const bags = document.createElement("div"); bags.className = "bags-on-map"; bags.textContent = "🧳"; bags.classList.add("is-off");
      const start = airportFor(plan.arrive);
      markers.bags = new maplibregl.Marker({ element: bags, anchor: "bottom", offset: [0, -16] }).setLngLat([start.lng, start.lat]).addTo(map);
      refreshMapForPlan();
      focusChapter(currentCh, plan.days[currentDay - 1]);
    });
  }

  // ── plan switch ────────────────────────────────────────────────────────
  function setPlan(id, opts = {}) {
    plan = planById(id);
    document.body.dataset.plan = plan.id;
    store.set("plan", plan.id);
    $$("[data-set-plan]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.setPlan === plan.id)));
    buildScrub();
    refreshMapForPlan();
    renderBudget();
    observeChapters();
    if (opts.announce) toast(plan.label);
    if (currentCh === "day") {
      const el = $(`.chapter[data-plan="${plan.id}"][data-day="${Math.max(1, currentDay)}"]`);
      if (el && opts.keepPlace) el.scrollIntoView({ block: "center" });
    } else focusChapter(currentCh, null);
  }

  // ── chapters ───────────────────────────────────────────────────────────
  let io = null;
  function activate(el) {
    const ch = el.dataset.ch, n = Number(el.dataset.day || 0);
    if (ch === currentCh && n === currentDay) return;
    currentCh = ch; currentDay = n; document.body.dataset.ch = ch;
    const day = n ? plan.days[n - 1] : null;
    $$(".scrub button[data-n]").forEach((b) => b.classList.toggle("is-now", Number(b.dataset.n) === n));
    focusChapter(ch, day);
  }
  function observeChapters() {
    if (!("IntersectionObserver" in window)) return;
    if (io) io.disconnect();
    io = new IntersectionObserver((entries) => { for (const e of entries) if (e.isIntersecting) activate(e.target); }, { rootMargin: "-50% 0px -50% 0px", threshold: 0 });
    $$(".chapter").forEach((c) => { if (c.offsetParent !== null) io.observe(c); });
  }
  function buildScrub() {
    const s = $(".scrub"); if (!s) return;
    s.innerHTML = `<button class="play" type="button" aria-label="Play the journey" title="Play the journey">▶</button>` +
      plan.days.map((d) => `<button type="button" data-n="${d.n}" data-s="${d.status}" title="Day ${d.n} · ${d.title}" aria-label="Day ${d.n}: ${d.title}">${d.n}</button>`).join("");
    $(".play", s).addEventListener("click", togglePlay);
    $$("button[data-n]", s).forEach((b) => b.addEventListener("click", () => { stopPlay(); gotoDay(Number(b.dataset.n)); }));
  }
  function gotoDay(n) {
    const el = $(`.chapter[data-plan="${plan.id}"][data-day="${n}"] .card`);
    if (el) el.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "center" });
  }

  // ── play the journey ───────────────────────────────────────────────────
  let playing = false, playTimer = 0;
  function stopPlay() {
    if (!playing) return;
    playing = false; clearTimeout(playTimer);
    $$(".play, [data-play]").forEach((b) => { if (b.classList.contains("play")) b.textContent = "▶"; });
  }
  function togglePlay() {
    if (playing) return stopPlay();
    playing = true;
    $$(".play").forEach((b) => (b.textContent = "❚❚"));
    let n = currentCh === "day" && currentDay < plan.days.length ? currentDay + 1 : 1;
    const step = () => {
      if (!playing) return;
      if (n > plan.days.length) { stopPlay(); return; }
      const d = plan.days[n - 1];
      gotoDay(n); n++;
      playTimer = setTimeout(step, d.status === "transfer" ? 7200 : 5600);
    };
    step();
  }
  for (const ev of ["wheel", "touchmove", "keydown"]) addEventListener(ev, (e) => { if (playing && (ev !== "keydown" || ["ArrowDown", "ArrowUp", "PageDown", "PageUp", " ", "Escape"].includes(e.key))) stopPlay(); }, { passive: true });

  // ── explore mode ───────────────────────────────────────────────────────
  let scrollBefore = 0;
  const filters = { stays: true, do: true, eat: false };
  function applyFilters() {
    if (!mapReady) return;
    map.setLayoutProperty("pois-do", "visibility", filters.do ? "visible" : "none");
    map.setLayoutProperty("pois-eat", "visibility", filters.eat ? "visible" : "none");
    map.setLayoutProperty("pois-label", "visibility", filters.do || filters.eat ? "visible" : "none");
    map.setFilter("pois-label", ["in", ["get", "kind"], ["literal", [filters.do ? "do" : "-", filters.eat ? "eat" : "-"]]]);
    for (const m of Object.values(markers.stays)) m.getElement().style.display = filters.stays ? "" : "none";
    $$("[data-filter]").forEach((b) => b.setAttribute("aria-pressed", String(!!filters[b.dataset.filter])));
  }
  function enterExplore(target) {
    stopPlay();
    if (!mapReady) { toast("The map is still loading"); return; }
    if (!document.body.classList.contains("explore")) scrollBefore = scrollY;
    document.body.classList.add("explore");
    map.scrollZoom.enable(); map.dragPan.enable(); map.touchZoomRotate.enable();
    refreshMapForPlan(); applyFilters();
    setSource("route-done", planFeatures(99).done); setSource("today", fc([])); setSource("route-trip", fc([]));
    markers.bags.getElement().classList.add("is-off");
    map.resize();
    if (target) { flyToCoords([[target.lng, target.lat]], { zoom: 13.2, pitch: 55 }); setTimeout(() => openPopup([target.lng, target.lat], target), 900); }
    else flyToCoords(T.bounds, { pitch: 38, maxZoom: 10.2, margin: 0.1 });
  }
  function leaveExplore(hash) {
    if (!document.body.classList.contains("explore")) return;
    document.body.classList.remove("explore");
    if (popup) popup.remove();
    map.scrollZoom.disable();
    if (!isWide() || matchMedia("(pointer: coarse)").matches) { map.dragPan.disable(); map.touchZoomRotate.disable(); }
    for (const l of ["pois-do", "pois-eat", "pois-label"]) map.setLayoutProperty(l, "visibility", "none");
    for (const m of Object.values(markers.stays)) m.getElement().style.display = "";
    refreshMapForPlan();
    if (hash) { const el = document.getElementById(hash); if (el) { el.scrollIntoView({ block: "start" }); return; } }
    scrollTo(0, scrollBefore);
    const prev = currentCh, pd = currentDay; currentCh = ""; currentDay = -1;
    const el = pd ? $(`.chapter[data-plan="${plan.id}"][data-day="${pd}"]`) : $(`.chapter[data-ch="${prev}"]`);
    if (el) activate(el);
  }

  // ── countdown ──────────────────────────────────────────────────────────
  function tickCountdown() {
    const box = $(".count"); if (!box) return;
    const ms = Date.parse(T.startDate + "T00:00:00+08:00") - Date.now();
    if (ms <= 0) { box.innerHTML = `<div><b>♥</b><span>You are in ${PLACE}</span></div>`; return; }
    const d = Math.floor(ms / 864e5), h = Math.floor(ms / 36e5) % 24, m = Math.floor(ms / 6e4) % 60;
    box.innerHTML = `<div><b>${d}</b><span>days</span></div><div><b>${h}</b><span>hours</span></div><div><b>${m}</b><span>minutes</span></div>`;
  }

  // ── checklists ─────────────────────────────────────────────────────────
  function initChecks() {
    const state = store.get("checks", {});
    const paint = () => $$("[data-progress]").forEach((p) => {
      const boxes = $$(`input[data-g="${p.dataset.progress}"]`), done = boxes.filter((b) => b.checked).length;
      const bar = $("i", p); if (bar) bar.style.width = (boxes.length ? (done / boxes.length) * 100 : 0) + "%";
      const lbl = $(`[data-progress-label="${p.dataset.progress}"]`); if (lbl) lbl.textContent = `${done} of ${boxes.length} done`;
    });
    $$("input[type=checkbox][data-k]").forEach((b) => {
      b.checked = !!state[b.dataset.k];
      b.addEventListener("change", () => { state[b.dataset.k] = b.checked; store.set("checks", state); paint(); });
    });
    paint();
  }

  // ── budget ─────────────────────────────────────────────────────────────
  let currency = store.get("cur", "USD");
  const SYM = { USD: "$", EUR: "€", IDR: "Rp ", CNY: "¥", HKD: "HK$" };
  function money(usd) {
    const v = usd * (T.fx[currency] || 1);
    if (currency === "IDR") return SYM.IDR + (Math.round(v / 1e5) / 10).toLocaleString("en", { maximumFractionDigits: 1 }) + "m";
    return SYM[currency] + Math.round(v).toLocaleString("en");
  }
  function renderBudget() {
    const root = $("#budget-app"); if (!root) return;
    const b = T.budget[plan.id]; if (!b) return;
    const picks = store.get("stays:" + plan.id, {});
    let total = 0; const parts = [];
    let html = "";
    b.legs.forEach((leg, i) => {
      const chosen = leg.options.find((o) => o.id === picks[i]) || leg.options[0];
      const cost = chosen.price * leg.nights; total += cost; parts.push(["Stays", cost]);
      html += `<div class="brow"><span><b>${leg.label}</b></span><output>${money(cost)}</output>
        <select data-leg="${i}" aria-label="Where to stay: ${leg.label}">${leg.options.map((o) => `<option value="${o.id}"${o.id === chosen.id ? " selected" : ""}>${o.name} · about ${money(o.price)}/night</option>`).join("")}</select></div>`;
    });
    for (const l of b.lines) {
      total += l.usd; parts.push([l.group, l.usd]);
      html += `<div class="brow"><span><b>${l.label}</b></span><output>${money(l.usd)}</output><small>${l.note}</small></div>`;
    }
    root.innerHTML = html;
    $$("select[data-leg]", root).forEach((s) => s.addEventListener("change", () => { picks[s.dataset.leg] = s.value; store.set("stays:" + plan.id, picks); renderBudget(); }));
    const groups = {}; for (const [g, v] of parts) groups[g] = (groups[g] || 0) + v;
    const max = Math.max(...Object.values(groups));
    const tot = $("#budget-total"); if (tot) tot.textContent = money(total);
    const per = $("#budget-per"); if (per) per.textContent = `${money(total / 2)} each · ${money(total / plan.days.length)} a day for two · flights not included`;
    const bars = $("#budget-bars"); if (bars) bars.innerHTML = Object.entries(groups).map(([g, v]) => `<div><span>${g}</span><i style="width:${Math.max(2, (v / max) * 100)}%"></i><span>${money(v)}</span></div>`).join("");
    const name = $("#budget-plan"); if (name) name.textContent = plan.label;
    $$("[data-cur]").forEach((x) => x.setAttribute("aria-pressed", String(x.dataset.cur === currency)));
  }

  // ── calendar export ────────────────────────────────────────────────────
  function downloadIcs() {
    const esc = (s) => String(s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
    const ymd = (iso, add = 0) => { const d = new Date(Date.parse(iso) + add * 864e5); return d.toISOString().slice(0, 10).replace(/-/g, ""); };
    const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
    const ev = plan.days.map((d) => ["BEGIN:VEVENT", `UID:${T.tripSlug}-${plan.id}-${d.n}@honeymoon`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${ymd(d.date)}`, `DTEND;VALUE=DATE:${ymd(d.date, 1)}`,
      `SUMMARY:${esc(`${PLACE} day ${d.n} · ${d.title}`)}`, `LOCATION:${esc(d.where)}`, `DESCRIPTION:${esc(d.summary)}`, "TRANSP:TRANSPARENT", "END:VEVENT"].join("\r\n"));
    const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//honeymoon//atlas//EN", "CALSCALE:GREGORIAN", `X-WR-CALNAME:${esc(T.title)}`, ...ev, "END:VCALENDAR"].join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([ics], { type: "text/calendar" }));
    a.download = `${T.tripSlug}-${plan.id}.ics`; document.body.appendChild(a); a.click(); a.remove();
    toast("Calendar file saved — open it to add all 14 days");
  }

  // ── vault (AES-GCM, key from passphrase via PBKDF2) ────────────────────
  const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  async function openVault(pass) {
    const v = T.vault, enc = new TextEncoder();
    const base = await crypto.subtle.importKey("raw", enc.encode(pass.trim().toLowerCase()), "PBKDF2", false, ["deriveKey"]);
    const key = await crypto.subtle.deriveKey({ name: "PBKDF2", salt: b64(v.salt), iterations: v.iter, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64(v.iv) }, key, b64(v.ct));
    return JSON.parse(new TextDecoder().decode(plain));
  }
  function initVault() {
    const form = $("#vault-form"); if (!form || !T.vault) return;
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const err = $(".vault .err"), out = $(".vault-open");
      try {
        const items = await openVault($("input", form).value);
        const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
        out.innerHTML = items.map((s) => `<div class="secret"><div class="when">${esc(s.when)}</div><h4>${esc(s.title)}</h4><p>${esc(s.body)}</p>${s.cost ? `<p><b>${esc(s.cost)}</b></p>` : ""}</div>`).join("");
        form.hidden = true; err.textContent = ""; $(".vault .lock").textContent = "🔓";
      } catch { err.textContent = "That is not the passphrase. Nice try."; }
    });
  }

  // ── wiring ─────────────────────────────────────────────────────────────
  document.addEventListener("click", (e) => {
    const t = e.target.closest("[data-set-plan],[data-play],[data-explore],[data-filter],[data-show],[data-copy],[data-ics],[data-cur],[data-sat],[data-leave-explore],[data-print],[data-fly]");
    if (!t) return;
    if (t.dataset.setPlan) setPlan(t.dataset.setPlan, { announce: true, keepPlace: true });
    else if ("play" in t.dataset) { if (!playing && currentCh !== "day") gotoDay(1); togglePlay(); }
    else if ("explore" in t.dataset) document.body.classList.contains("explore") ? leaveExplore() : enterExplore();
    else if (t.dataset.filter) { filters[t.dataset.filter] = !filters[t.dataset.filter]; applyFilters(); }
    else if (t.dataset.show) { const p = T.stays[t.dataset.show] || T.pois.find((x) => x.id === t.dataset.show); if (p) enterExplore(p); }
    else if (t.dataset.copy) { const src = document.getElementById(t.dataset.copy); if (src && navigator.clipboard) navigator.clipboard.writeText(src.textContent.trim()).then(() => toast("Copied — paste it to your driver")); }
    else if ("ics" in t.dataset) downloadIcs();
    else if (t.dataset.cur) { currency = t.dataset.cur; store.set("cur", currency); renderBudget(); }
    else if ("sat" in t.dataset) { if (mapReady) { const on = map.getLayoutProperty("sat", "visibility") !== "visible"; map.setLayoutProperty("sat", "visibility", on ? "visible" : "none"); for (const l of ["lc-farm", "lc-grass", "lc-wood", "lc-sand", "hills"]) map.setLayoutProperty(l, "visibility", on ? "none" : "visible"); t.setAttribute("aria-pressed", String(on)); } }
    else if ("leaveExplore" in t.dataset) { e.preventDefault(); leaveExplore((t.getAttribute("href") || "").slice(1)); }
    else if ("print" in t.dataset) print();
    else if (t.dataset.fly && mapReady) {
      const [lng, lat] = t.dataset.fly.split(",").map(Number);
      const move = { center: [lng, lat], zoom: 14.6, pitch: 55, bearing: map.getBearing(), padding: camPadding(), essential: true };
      if (reduceMotion) map.jumpTo(move); else map.flyTo({ ...move, duration: 1800 });
      $$(".fpin.is-on").forEach((b) => b.classList.toggle("is-on", b === t));
      t.classList.add("is-on");
    }
  });
  addEventListener("keydown", (e) => { if (e.key === "Escape") leaveExplore(); });
  const sheets = $(".sheets"), bar = $(".bar"), scrub = $(".scrub");
  addEventListener("scroll", () => {
    const top = sheets ? sheets.getBoundingClientRect().top : Infinity;
    document.body.classList.toggle("sheets", top < innerHeight * 0.75);
    if (bar) bar.classList.toggle("is-solid", scrollY > innerHeight * 0.6);
    if (scrub) scrub.classList.toggle("is-on", scrollY > innerHeight * 0.6);
  }, { passive: true });
  addEventListener("resize", () => { if (mapReady) map.resize(); });

  document.body.dataset.plan = plan.id; document.body.dataset.ch = "intro";
  window.__atlas = { map: () => map };
  tickCountdown(); setInterval(tickCountdown, 30000);
  initChecks(); initVault();
  setPlan(plan.id);
  initMap();
})();
