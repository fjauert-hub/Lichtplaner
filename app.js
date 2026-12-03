'use strict';

/* ---------- Hilfen ---------- */
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* privat/voll */ } }
};
const MIN = 60000;
let toastTimer = null;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
}
function fit(canvas) {
  const r = canvas.getBoundingClientRect();
  const d = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.round(r.width * d));
  canvas.height = Math.max(1, Math.round(r.height * d));
  const g = canvas.getContext('2d');
  g.setTransform(d, 0, 0, d, 0, 0);
  return { g, w: r.width, h: r.height };
}

/* ---------- Zustand ---------- */
const savedLoc = store.get('lp.loc', { lat: 52.52, lon: 13.405, name: 'Berlin' });
const browserTz = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch (e) { return 'UTC'; } })();
const state = {
  lat: savedLoc.lat, lon: savedLoc.lon, name: savedLoc.name,
  tz: browserTz, dayKey: '', minutes: 720, userTime: false,
  weather: null, weatherError: '', spots: store.get('lp.spots', []),
  tab: 'forecast', mapKind: 'osm'
};
const dayCache = new Map();

function nowMinutes() { return Math.round(TZ.minutesOfDay(new Date(), state.tz)); }
function setToNow() {
  state.dayKey = TZ.dayKey(new Date(), state.tz);
  state.minutes = nowMinutes();
  state.userTime = false;
}
setToNow();

function instant() { return new Date(TZ.startOfDay(state.dayKey, state.tz).valueOf() + state.minutes * MIN); }

/* ---------- Tagesdaten (Sonne/Mond) ---------- */
function getDay(key) {
  const ck = [state.lat.toFixed(4), state.lon.toFixed(4), state.tz, key].join('|');
  if (dayCache.has(ck)) return dayCache.get(ck);
  const start = TZ.startOfDay(key, state.tz);
  const noon = new Date(start.valueOf() + 12 * 3600000);
  const d = { key, start, noon };
  d.sun = Astro.sunTimes(noon, state.lat, state.lon);
  d.moon = Astro.moonTimes(start, state.lat, state.lon);
  d.light = Astro.moonLight(noon);
  d.sunCurve = []; d.moonCurve = [];
  for (let k = 0; k <= 144; k++) {
    const t = new Date(start.valueOf() + k * 10 * MIN);
    d.sunCurve.push(Astro.sunPosition(t, state.lat, state.lon).altitude);
    d.moonCurve.push(Astro.moonPosition(t, state.lat, state.lon).altitude);
  }
  dayCache.set(ck, d);
  return d;
}

/* ---------- Ort ---------- */
function setLocation(lat, lon, name, fromGeo) {
  state.lat = lat; state.lon = lon;
  state.name = name || (lat.toFixed(3) + '°, ' + lon.toFixed(3) + '°');
  state.weather = null; state.weatherError = '';
  dayCache.clear();
  store.set('lp.loc', { lat, lon, name: state.name });
  renderAll();
  if (!name) reverseName(lat, lon);
  loadWeather(true);
  if (map) { map.setView([lat, lon], fromGeo ? 13 : map.getZoom()); }
}

async function reverseName(lat, lon) {
  try {
    const r = await fetch('https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=14&accept-language=de&lat=' + lat + '&lon=' + lon);
    const j = await r.json();
    if (Math.abs(state.lat - lat) > 1e-9 || Math.abs(state.lon - lon) > 1e-9) return;
    const a = j.address || {};
    const nm = a.suburb || a.village || a.town || a.city || a.hamlet || a.county || j.name;
    const extra = a.city || a.town || a.village || a.state;
    if (nm) {
      state.name = nm + (extra && extra !== nm ? ', ' + extra : '');
      store.set('lp.loc', { lat, lon, name: state.name });
      renderHeader();
    }
  } catch (e) { /* offline: Koordinaten bleiben stehen */ }
}

/* ---------- Wetter laden ---------- */
async function loadWeather(force) {
  const cached = store.get('lp.wx', null);
  if (!force && cached && Math.abs(cached.lat - state.lat) < 0.02 && Math.abs(cached.lon - state.lon) < 0.02 &&
      Date.now() - cached.w.fetched < 6 * 3600000) {
    applyWeather(cached.w);
    return;
  }
  const btn = $('#refreshBtn');
  btn.classList.add('spin');
  const lat = state.lat, lon = state.lon;
  try {
    const w = await Weather.fetchForecast(lat, lon);
    if (lat !== state.lat || lon !== state.lon) return;
    store.set('lp.wx', { lat, lon, w });
    state.weatherError = '';
    applyWeather(w);
  } catch (e) {
    if (lat !== state.lat || lon !== state.lon) return;
    state.weatherError = 'Wetter konnte nicht geladen werden. Bist du online?';
    if (cached && Math.abs(cached.lat - lat) < 0.02 && Math.abs(cached.lon - lon) < 0.02) {
      state.weatherError += ' Zeige gespeicherte Daten vom ' + TZ.dateTime(new Date(cached.w.fetched), state.tz) + '.';
      state.weather = cached.w;
    }
    renderAll();
    toast('Wetter nicht erreichbar');
  } finally {
    btn.classList.remove('spin');
  }
}

function applyWeather(w) {
  state.weather = w;
  if (w.tz && w.tz !== state.tz) {
    state.tz = w.tz;
    dayCache.clear();
    if (!state.userTime) setToNow();
  }
  renderAll();
}

/* ---------- Kopf ---------- */
function renderHeader() {
  $('#placeName').textContent = state.name;
  $('#placeSub').textContent = state.lat.toFixed(4) + '° N, ' + state.lon.toFixed(4) + '° O · ' + state.tz.replace('_', ' ');
}

/* ---------- Vorhersage ---------- */
function dayLabel(i, d) {
  if (i === 0) return 'Heute';
  if (i === 1) return 'Morgen';
  return new Intl.DateTimeFormat('de-DE', { timeZone: state.tz, weekday: 'long' }).format(d.noon);
}

function scoresFor(d) {
  const w = state.weather;
  if (!w) return {};
  const out = {};
  const s = d.sun;
  if (s.sunrise) out.rise = Weather.lightScore(w, s.sunrise.valueOf() - 25 * MIN, s.sunrise.valueOf() + 45 * MIN);
  if (s.sunset) {
    out.set = Weather.lightScore(w, s.sunset.valueOf() - 45 * MIN, s.sunset.valueOf() + 25 * MIN);
    const t0 = s.sunset.valueOf() + 90 * MIN, t1 = t0 + 4 * 3600000;
    const mid = new Date((t0 + t1) / 2);
    const mp = Astro.moonPosition(mid, state.lat, state.lon);
    out.night = Weather.nightScore(w, t0, t1, Astro.moonLight(mid).fraction, mp.altitude > 0);
  }
  return out;
}

function badge(sc) { return sc ? '<span class="badge ' + sc.level + '">' + sc.score + ' · ' + sc.label + '</span>' : ''; }
function meter(sc) { return sc ? '<div class="meter"><i class="' + sc.level + '" style="width:' + Math.max(4, sc.score) + '%"></i></div>' : ''; }

function stripSvg(d) {
  const w = state.weather;
  if (!w) return '';
  let r = '';
  for (let h = 0; h < 24; h++) {
    const ms = d.start.valueOf() + (h + 0.5) * 3600000;
    const c = Weather.at(w, 'cloud_cover', ms);
    const p = Weather.at(w, 'precipitation_probability', ms) || 0;
    const v = c == null ? 0 : c / 100;
    const col = 'rgb(' + Math.round(44 + v * 120) + ',' + Math.round(74 + v * 95) + ',' + Math.round(122 + v * 55) + ')';
    r += '<rect x="' + h * 10 + '" y="0" width="10.2" height="34" fill="' + col + '"/>';
    if (p > 10) r += '<rect x="' + h * 10 + '" y="' + (34 - 14 * p / 100) + '" width="10.2" height="' + 14 * p / 100 + '" fill="#4aa3ff" opacity="0.85"/>';
  }
  const x = date => date ? ((date.valueOf() - d.start.valueOf()) / 3600000 * 10) : null;
  const xr = x(d.sun.sunrise), xs = x(d.sun.sunset);
  if (xr != null) r += '<rect x="0" y="0" width="' + Math.max(0, xr) + '" height="34" fill="#000" opacity="0.5"/>';
  if (xs != null) r += '<rect x="' + Math.min(240, xs) + '" y="0" width="' + Math.max(0, 240 - xs) + '" height="34" fill="#000" opacity="0.5"/>';
  if (xr != null) r += '<rect x="' + xr + '" y="0" width="1.6" height="34" fill="#ffb340"/>';
  if (xs != null) r += '<rect x="' + xs + '" y="0" width="1.6" height="34" fill="#ff6b4a"/>';
  return '<svg class="strip" viewBox="0 0 240 34" preserveAspectRatio="none">' + r + '</svg>';
}

function renderForecast() {
  const el = $('#tab-forecast');
  const todayKey = TZ.dayKey(new Date(), state.tz);
  let html = '';
  if (state.weatherError) html += '<div class="card hint">' + esc(state.weatherError) + '</div>';
  if (!state.weather && !state.weatherError) html += '<div class="empty">Wetter wird geladen …</div>';

  const days = [];
  for (let i = 0; i < 10; i++) days.push(getDay(TZ.addDays(todayKey, i)));
  const scores = days.map(scoresFor);

  if (state.weather) {
    let best = null;
    days.forEach((d, i) => {
      for (const kind of ['rise', 'set']) {
        const sc = scores[i][kind];
        if (sc && (!best || sc.score > best.sc.score)) best = { sc, d, kind, i };
      }
    });
    if (best) {
      const when = best.kind === 'rise' ? 'Sonnenaufgang' : 'Sonnenuntergang';
      html += '<div class="card best"><small>Bestes Licht in den nächsten 10 Tagen</small><br>' +
        '<b>' + esc(dayLabel(best.i, best.d)) + ', ' + esc(TZ.dateShort(best.d.noon, state.tz)) + ' · ' + when + ' ' + TZ.time(best.d.sun[best.kind === 'rise' ? 'sunrise' : 'sunset'], state.tz) + '</b> ' +
        badge(best.sc) + '</div>';
    }
  }

  days.forEach((d, i) => {
    const sc = scores[i];
    const chip = (title, icon, time, s) =>
      '<div class="chip"><div class="t"><span>' + icon + ' ' + title + '</span></div>' +
      '<div class="time">' + (time ? TZ.time(time, state.tz) : '—') + '</div>' +
      (s ? badge(s) + meter(s) + '<div class="hint">' + esc(s.hints.join(' · ')) + '</div>' : '<div class="hint">' + (state.weather ? '' : '…') + '</div>') + '</div>';
    html += '<div class="card day" data-day="' + d.key + '">' +
      '<div class="head"><span class="d">' + esc(dayLabel(i, d)) + '</span><span class="m">' + esc(TZ.dateShort(d.noon, state.tz)) +
      ' · ' + moonEmoji(d.light.phase) + ' ' + Math.round(d.light.fraction * 100) + ' %</span></div>' +
      '<div class="chips">' + chip('Aufgang', '🌅', d.sun.sunrise, sc.rise) + chip('Untergang', '🌇', d.sun.sunset, sc.set) + '</div>' +
      stripSvg(d) +
      '<div class="foot"><span>' + (sc.night ? '✨ Sterne: ' + sc.night.score + ' (' + sc.night.label + ')' : '') + '</span>' +
      '<span>' + dayFacts(d) + '</span></div></div>';
  });
  html += '<div class="legendnote hint" style="margin:8px 4px 20px">Bewertung 0–100: Wolken in mittlerer/hoher Höhe bei freiem Horizont geben die schönsten Farben. Tiefe Wolken, Regen und Dunst senken den Wert. Der Balken zeigt die Bewölkung pro Stunde (dunkel = klar, hell = bewölkt, blau = Regenrisiko).</div>';
  el.innerHTML = html;
}

function dayFacts(d) {
  const w = state.weather;
  if (!w) return '';
  const s = Weather.summary(w, d.start.valueOf() + 6 * 3600000, d.start.valueOf() + 20 * 3600000);
  return '🌡 ' + Math.round(s.temp) + '° · 🌬 ' + Math.round(s.wind) + ' km/h · 🌧 ' + Math.round(s.pop) + ' %';
}

function moonEmoji(phase) {
  const p = phase - Math.floor(phase);
  return ['🌑', '🌒', '🌓', '🌔', '🌕', '🌖', '🌗', '🌘'][Math.floor(p * 8 + 0.5) % 8];
}

/* ---------- Tages-Detail (Sheet) ---------- */
function openSheet(html) {
  $('#sheetBody').innerHTML = html;
  $('#sheet').hidden = false;
  $('#sheet .panel').scrollTop = 0;
}
function closeSheet() { $('#sheet').hidden = true; }

function layerBars(s) {
  const row = (name, v) => '<div class="row2"><span class="lbl">' + name + '</span><span style="flex:1.4"><div class="meter" style="margin:0"><i class="mid" style="width:' + Math.round(v) + '%;background:#9aa8c8"></i></div></span><span class="val" style="width:46px">' + Math.round(v) + ' %</span></div>';
  return row('Tiefe Wolken', s.low) + row('Mittelhohe Wolken', s.mid) + row('Hohe Wolken', s.high);
}

function openDay(key) {
  const d = getDay(key);
  const sc = scoresFor(d);
  const w = state.weather;
  let html = '<button class="close" id="closeSheet">✕</button><div class="sheet-title">' + esc(TZ.dateLong(d.noon, state.tz)) + '</div>' +
    '<small>' + esc(state.name) + '</small>';
  const block = (title, icon, time, s) => {
    if (!time) return '';
    let h = '<h2>' + icon + ' ' + title + ' · ' + TZ.time(time, state.tz) + ' (' + Math.round(Astro.sunPosition(time, state.lat, state.lon).azimuth) + '° ' + Astro.compassName(Astro.sunPosition(time, state.lat, state.lon).azimuth) + ')</h2><div class="card">';
    if (!s) return h + 'Keine Wetterdaten.</div>';
    h += badge(s) + meter(s) + '<div class="hint">' + esc(s.hints.join(' · ') || ' ') + '</div>' + layerBars(s.s) +
      '<div class="grid2" style="margin-top:8px"><div class="box"><b>Regen</b>' + Math.round(s.s.pop) + ' % Risiko</div>' +
      '<div class="box"><b>Sicht</b>' + (s.s.vis / 1000).toFixed(1) + ' km</div>' +
      '<div class="box"><b>Wind</b>' + Math.round(s.s.wind) + ' km/h, Böen ' + Math.round(s.s.gust) + '</div>' +
      '<div class="box"><b>Temperatur</b>' + Math.round(s.s.temp) + ' °C · ' + Math.round(s.s.hum) + ' % Feuchte</div></div></div>';
    return h;
  };
  html += block('Sonnenaufgang', '🌅', d.sun.sunrise, sc.rise);
  html += block('Sonnenuntergang', '🌇', d.sun.sunset, sc.set);
  if (w) {
    html += '<h2>Stunde für Stunde</h2><div class="card"><canvas id="hourly" style="height:178px"></canvas>' +
      '<div class="legend">Hell = mehr Wolken bzw. Regenrisiko · gelbe Linie Sonnenaufgang, rote Sonnenuntergang</div></div>';
  }
  if (sc.night) {
    html += '<h2>✨ Sterne nach Sonnenuntergang</h2><div class="card">' + badge(sc.night) + meter(sc.night) +
      '<div class="hint">Bewölkung ' + Math.round(sc.night.s.total) + ' %, Mond ' + Math.round(d.light.fraction * 100) + ' % beleuchtet</div></div>';
  }
  html += '<button class="btn primary" id="toSun" data-day="' + key + '">In Sonne &amp; Mond ansehen</button>';
  openSheet(html);
  if (w) drawHourly($('#hourly'), d);
}

function drawHourly(canvas, d) {
  const w = state.weather;
  const { g, w: W, h: H } = fit(canvas);
  const left = 62, top = 4, rowH = 30, gap = 4;
  const colW = (W - left) / 24;
  const rows = [['Tief', 'cloud_cover_low'], ['Mittel', 'cloud_cover_mid'], ['Hoch', 'cloud_cover_high'], ['Regen', 'precipitation_probability']];
  g.font = '11px -apple-system, system-ui, sans-serif';
  g.textBaseline = 'middle';
  rows.forEach((r, ri) => {
    const y = top + ri * (rowH + gap);
    g.fillStyle = '#8b94ab';
    g.textAlign = 'left';
    g.fillText(r[0], 0, y + rowH / 2);
    for (let h = 0; h < 24; h++) {
      const ms = d.start.valueOf() + (h + 0.5) * 3600000;
      const v = (Weather.at(w, r[1], ms) || 0) / 100;
      g.fillStyle = '#1d2438';
      g.fillRect(left + h * colW, y, colW - 1, rowH);
      g.fillStyle = ri === 3 ? 'rgba(74,163,255,' + (0.1 + v * 0.9) + ')' : 'rgba(205,215,235,' + (0.06 + v * 0.9) + ')';
      g.fillRect(left + h * colW, y, colW - 1, rowH);
    }
  });
  const bottom = top + 4 * (rowH + gap);
  g.fillStyle = '#8b94ab';
  g.textAlign = 'center';
  for (let h = 0; h < 24; h += 3) g.fillText(String(h), left + (h + 0.5) * colW, bottom + 8);
  const mark = (date, color) => {
    if (!date) return;
    const x = left + (date.valueOf() - d.start.valueOf()) / 3600000 * colW;
    g.fillStyle = color;
    g.fillRect(x - 1, top - 2, 2, bottom - top);
  };
  mark(d.sun.sunrise, '#ffb340');
  mark(d.sun.sunset, '#ff6b4a');
}

/* ---------- Sonne & Mond ---------- */
function buildSunSkeleton() {
  $('#tab-sun').innerHTML =
    '<div class="sheet-title" id="sunHead" style="margin-top:10px"></div>' +
    '<canvas id="compass"></canvas>' +
    '<div class="grid2" id="nowBoxes"></div>' +
    '<h2>Tagesverlauf</h2><div class="card"><canvas id="graph"></canvas>' +
    '<div class="legend">Gelb: Sonne · weiß gestrichelt: Mond · Ziehen setzt die Uhrzeit</div></div>' +
    '<h2>Sonne</h2><div class="card" id="sunTimes"></div>' +
    '<h2>Mond</h2><div class="card" id="moonCard"></div>' +
    '<div id="tipsCard"></div>';
  const g = $('#graph');
  const setFrom = e => {
    const r = g.getBoundingClientRect();
    state.minutes = Math.round(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * 1440);
    state.userTime = true;
    onTimeChange();
  };
  g.addEventListener('pointerdown', e => { g.setPointerCapture(e.pointerId); setFrom(e); });
  g.addEventListener('pointermove', e => { if (e.buttons || e.pressure > 0) setFrom(e); });
}

function posBox(icon, title, pos) {
  return '<div class="box"><b>' + icon + ' ' + title + '</b>Richtung ' + Math.round(pos.azimuth) + '° ' + Astro.compassName(pos.azimuth) +
    '<br>Höhe ' + (pos.altitude >= 0 ? '+' : '') + pos.altitude.toFixed(1) + '° ' + (pos.altitude > 0 ? 'über' : 'unter') + ' dem Horizont</div>';
}

function updateSunFast() {
  if (state.tab !== 'sun') return;
  const t = instant();
  const sun = Astro.sunPosition(t, state.lat, state.lon), moon = Astro.moonPosition(t, state.lat, state.lon);
  const light = Astro.moonLight(t);
  $('#nowBoxes').innerHTML = posBox('☀️', 'Sonne', sun) + posBox('🌙', 'Mond', moon);
  drawCompass($('#compass'), sun, moon);
  drawGraph($('#graph'), sun, moon);
  const mc = $('#moonCanvas');
  if (mc) drawMoon(mc, light.phase);
  const mt = $('#moonTitle');
  if (mt) {
    mt.innerHTML = '<b style="font-size:16px">' + Astro.phaseName(light.phase) + '</b><br>' + Math.round(light.fraction * 100) + ' % beleuchtet<br><small>Entfernung ' +
      Math.round(light.distance).toLocaleString('de-DE') + ' km' + (light.distance < 361000 ? ' · nah (Supermond-Größe)' : '') + '</small>';
  }
}

function timeRow(icon, label, text, sub, date) {
  const m = date ? TZ.minutesOfDay(date, state.tz) : null;
  return '<div class="row2' + (date ? ' tap' : '') + '"' + (m != null ? ' data-min="' + Math.round(m) + '"' : '') + '><span class="ico">' + icon + '</span><span class="lbl">' + label +
    '</span><span class="val">' + text + (sub ? '<small>' + sub + '</small>' : '') + '</span></div>';
}

function azText(date, kind) {
  if (!date) return '';
  const az = (kind === 'moon' ? Astro.moonPosition : Astro.sunPosition)(date, state.lat, state.lon).azimuth;
  return Math.round(az) + '° ' + Astro.compassName(az);
}

function updateSunDay() {
  if (state.tab !== 'sun') return;
  const d = getDay(state.dayKey), s = d.sun, tz = state.tz;
  $('#sunHead').textContent = TZ.dateLong(d.noon, tz);
  const range = (a, b) => TZ.time(a, tz) + ' – ' + TZ.time(b, tz);
  let h = '';
  if (!s.sunrise && !s.sunset) h += '<div class="hint">Polartag oder Polarnacht: Die Sonne geht nicht auf oder nicht unter.</div>';
  if (s.dawnAstro) h += timeRow('✨', 'Astronomische Dämmerung', TZ.time(s.dawnAstro, tz), '', s.dawnAstro);
  if (s.blueMorningStart) h += timeRow('🔵', 'Blaue Stunde morgens', range(s.blueMorningStart, s.blueMorningEnd), '', s.blueMorningStart);
  if (s.sunrise) h += timeRow('🌅', 'Sonnenaufgang', TZ.time(s.sunrise, tz), azText(s.sunrise, 'sun'), s.sunrise);
  if (s.goldenMorningStart) h += timeRow('🟡', 'Goldene Stunde morgens', range(s.goldenMorningStart, s.goldenMorningEnd), '', s.goldenMorningStart);
  h += timeRow('☀️', 'Sonnenhöchststand', TZ.time(s.solarNoon, tz), azText(s.solarNoon, 'sun'), s.solarNoon);
  if (s.goldenEveningStart) h += timeRow('🟡', 'Goldene Stunde abends', range(s.goldenEveningStart, s.goldenEveningEnd), '', s.goldenEveningStart);
  if (s.sunset) h += timeRow('🌇', 'Sonnenuntergang', TZ.time(s.sunset, tz), azText(s.sunset, 'sun'), s.sunset);
  if (s.blueEveningStart) h += timeRow('🔵', 'Blaue Stunde abends', range(s.blueEveningStart, s.blueEveningEnd), '', s.blueEveningStart);
  if (s.duskAstro) h += timeRow('✨', 'Astronomische Nacht ab', TZ.time(s.duskAstro, tz), '', s.duskAstro);
  if (s.sunrise && s.sunset) {
    const m = Math.round((s.sunset - s.sunrise) / MIN);
    h += '<div class="hint" style="margin-top:6px">Tageslänge: ' + Math.floor(m / 60) + ' h ' + (m % 60) + ' min</div>';
  }
  $('#sunTimes').innerHTML = h;

  const nf = Astro.nextPhase(instant(), 0.5), nn = Astro.nextPhase(instant(), 0);
  let mh = '<div class="moonrow"><canvas id="moonCanvas"></canvas><div id="moonTitle"></div></div>';
  mh += timeRow('🌙', 'Mondaufgang', TZ.time(d.moon.rise, tz), azText(d.moon.rise, 'moon'), d.moon.rise);
  mh += timeRow('💤', 'Monduntergang', TZ.time(d.moon.set, tz), azText(d.moon.set, 'moon'), d.moon.set);
  mh += '<div class="row2"><span class="ico">🌕</span><span class="lbl">Nächster Vollmond</span><span class="val">' + (nf ? TZ.dateTime(nf, tz) : '—') + '</span></div>';
  mh += '<div class="row2"><span class="ico">🌑</span><span class="lbl">Nächster Neumond</span><span class="val">' + (nn ? TZ.dateTime(nn, tz) : '—') + '</span></div>';
  $('#moonCard').innerHTML = mh;

  const tips = buildTips(d);
  $('#tipsCard').innerHTML = tips.length ? '<h2>Foto-Hinweise</h2><div class="card"><ul class="tips">' + tips.map(t => '<li>' + esc(t) + '</li>').join('') + '</ul></div>' : '';
  updateSunFast();
}

function buildTips(d) {
  const out = [], s = d.sun, tz = state.tz;
  if (s.goldenEveningStart && s.goldenEveningEnd) {
    const m = Math.round((s.goldenEveningEnd - s.goldenEveningStart) / MIN);
    out.push('Goldene Stunde abends: ' + TZ.time(s.goldenEveningStart, tz) + ' – ' + TZ.time(s.goldenEveningEnd, tz) + ' (' + m + ' min), Sonne im ' + Astro.compassName(Astro.sunPosition(s.sunset, state.lat, state.lon).azimuth) + '.');
  }
  if (s.blueEveningStart) out.push('Blaue Stunde abends: ' + TZ.time(s.blueEveningStart, tz) + ' – ' + TZ.time(s.blueEveningEnd, tz) + '.');
  const full = d.light.fraction > 0.9;
  if (full && d.moon.rise && s.sunset && Math.abs(d.moon.rise - s.sunset) < 3600000) {
    out.push('Fast voller Mond geht um ' + TZ.time(d.moon.rise, tz) + ' auf, nahe am Sonnenuntergang: Richtung ' + azText(d.moon.rise, 'moon') + '. Ideal für große Mondmotive am Horizont.');
  }
  if (full && d.moon.set && s.sunrise && Math.abs(d.moon.set - s.sunrise) < 3600000) {
    out.push('Fast voller Mond geht um ' + TZ.time(d.moon.set, tz) + ' unter, nahe am Sonnenaufgang: Richtung ' + azText(d.moon.set, 'moon') + '.');
  }
  if (d.light.fraction < 0.25) out.push('Wenig Mondlicht: gute Nacht für Sterne und Milchstraße, am besten weit weg von Stadtlicht.');
  return out;
}

function drawCompass(canvas, sun, moon) {
  const { g, w, h } = fit(canvas);
  const cx = w / 2, cy = h / 2, r = Math.min(w, h) / 2 - 22;
  const pt = (az, rad) => [cx + rad * Math.sin(az * Math.PI / 180), cy - rad * Math.cos(az * Math.PI / 180)];
  g.clearRect(0, 0, w, h);
  g.beginPath(); g.arc(cx, cy, r, 0, 7); g.fillStyle = 'rgba(0,0,0,0.25)'; g.fill();
  g.strokeStyle = 'rgba(139,148,171,0.8)'; g.lineWidth = 1.5; g.stroke();
  for (let k = 0; k < 36; k++) {
    const long = k % 9 === 0, a = k * 10, p1 = pt(a, r), p2 = pt(a, r - (long ? 9 : 4));
    g.beginPath(); g.moveTo(p1[0], p1[1]); g.lineTo(p2[0], p2[1]);
    g.lineWidth = long ? 1.5 : 0.8; g.strokeStyle = 'rgba(139,148,171,0.8)'; g.stroke();
  }
  g.font = 'bold 13px -apple-system, system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  [['N', 0], ['O', 90], ['S', 180], ['W', 270]].forEach(([n, a]) => {
    const p = pt(a, r + 13); g.fillStyle = n === 'N' ? '#ff5a5a' : '#e8ecf5'; g.fillText(n, p[0], p[1]);
  });
  const d = getDay(state.dayKey);
  const tick = (date, kind, color) => {
    if (!date) return;
    const az = (kind === 'moon' ? Astro.moonPosition : Astro.sunPosition)(date, state.lat, state.lon).azimuth;
    const a = pt(az, r * 0.5), b = pt(az, r);
    g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]);
    g.strokeStyle = color; g.lineWidth = 2; g.setLineDash([3, 3]); g.stroke(); g.setLineDash([]);
  };
  tick(d.sun.sunrise, 'sun', '#ffb340'); tick(d.sun.sunset, 'sun', '#ff6b4a');
  tick(d.moon.rise, 'moon', '#4cd6ff'); tick(d.moon.set, 'moon', '#7a7cff');
  const line = (az, color, alpha, rad, size, fill) => {
    const p = pt(az, rad);
    g.globalAlpha = alpha;
    g.beginPath(); g.moveTo(cx, cy); g.lineTo(p[0], p[1]); g.strokeStyle = color; g.lineWidth = 2; g.stroke();
    g.beginPath(); g.arc(p[0], p[1], size, 0, 7); g.fillStyle = fill; g.fill();
    g.globalAlpha = 1;
  };
  line(sun.azimuth, '#ffe14a', sun.altitude > 0 ? 1 : 0.4, r - 14, 9, '#ffe14a');
  line(moon.azimuth, '#ffffff', moon.altitude > 0 ? 1 : 0.35, r - 14, 7, '#f4f2e6');
  g.beginPath(); g.arc(cx, cy, 3, 0, 7); g.fillStyle = '#ff5a5a'; g.fill();
}

function bandColor(alt) {
  if (alt < -18) return '#05081f';
  if (alt < -12) return '#0d1440';
  if (alt < -8) return '#1a296b';
  if (alt < -4) return '#335ac0';
  if (alt < 6) return '#f2a633';
  return '#8cc7f2';
}

function drawGraph(canvas, sunNow, moonNow) {
  const { g, w, h: H } = fit(canvas);
  const h = H - 16, d = getDay(state.dayKey), minA = -40, maxA = 90;
  const x = m => m / 1440 * w;
  const y = a => (maxA - Math.max(minA, Math.min(maxA, a))) / (maxA - minA) * h;
  g.clearRect(0, 0, w, H);
  const cw = w / 144;
  for (let k = 0; k < 144; k++) {
    g.fillStyle = bandColor((d.sunCurve[k] + d.sunCurve[k + 1]) / 2);
    g.globalAlpha = 0.9; g.fillRect(k * cw, 0, cw + 0.6, h); g.globalAlpha = 1;
  }
  g.setLineDash([4, 3]); g.strokeStyle = 'rgba(255,255,255,0.6)'; g.lineWidth = 1;
  g.beginPath(); g.moveTo(0, y(0)); g.lineTo(w, y(0)); g.stroke(); g.setLineDash([]);
  const curve = (arr, color, lw, dash) => {
    g.beginPath();
    arr.forEach((v, k) => { if (k === 0) g.moveTo(x(k * 10), y(v)); else g.lineTo(x(k * 10), y(v)); });
    g.strokeStyle = color; g.lineWidth = lw; g.setLineDash(dash || []); g.stroke(); g.setLineDash([]);
  };
  curve(d.moonCurve, 'rgba(255,255,255,0.85)', 1.5, [5, 3]);
  curve(d.sunCurve, '#ffe14a', 2.5);
  const cx = x(state.minutes);
  g.beginPath(); g.moveTo(cx, 0); g.lineTo(cx, h); g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.stroke();
  const dot = (a, r, fill, stroke) => {
    g.beginPath(); g.arc(cx, y(a), r, 0, 7); g.fillStyle = fill; g.fill(); g.strokeStyle = stroke; g.lineWidth = 1; g.stroke();
  };
  dot(sunNow.altitude, 5, '#ffe14a', '#000'); dot(moonNow.altitude, 4, '#fff', '#888');
  g.font = '10px -apple-system, system-ui, sans-serif'; g.fillStyle = '#8b94ab'; g.textAlign = 'center'; g.textBaseline = 'middle';
  [0, 6, 12, 18, 24].forEach(hr => g.fillText(String(hr), Math.min(Math.max(x(hr * 60), 8), w - 8), H - 7));
}

function drawMoon(canvas, phase) {
  const { g, w, h } = fit(canvas);
  const cx = w / 2, cy = h / 2, r = Math.min(w, h) / 2 - 3;
  g.clearRect(0, 0, w, h);
  g.beginPath(); g.arc(cx, cy, r, 0, 7); g.fillStyle = '#1a1c29'; g.fill();
  const waxing = phase < 0.5, k = Math.cos(2 * Math.PI * phase), side = waxing ? 1 : -1;
  g.beginPath();
  const steps = 60;
  for (let i = 0; i <= steps; i++) {
    const th = -Math.PI / 2 + Math.PI * i / steps;
    const px = cx + side * r * Math.cos(th), py = cy + r * Math.sin(th);
    if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
  }
  for (let i = 0; i <= steps; i++) {
    const th = Math.PI / 2 - Math.PI * i / steps;
    g.lineTo(cx + side * k * r * Math.cos(th), cy + r * Math.sin(th));
  }
  g.closePath(); g.fillStyle = '#f5f2e0'; g.fill();
  g.beginPath(); g.arc(cx, cy, r, 0, 7); g.strokeStyle = 'rgba(160,160,170,0.7)'; g.lineWidth = 1; g.stroke();
}

/* ---------- Karte ---------- */
let map = null, rayLayer = null, pinMarker = null, spotLayer = null, tiles = {};

function initMap() {
  if (map) { map.invalidateSize(); updateMap(); return; }
  map = L.map('map', { zoomControl: false, attributionControl: true }).setView([state.lat, state.lon], 12);
  tiles.osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' });
  tiles.sat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    { maxZoom: 19, attribution: 'Esri, Maxar, Earthstar Geographics' });
  tiles[state.mapKind].addTo(map);
  rayLayer = L.layerGroup().addTo(map);
  spotLayer = L.layerGroup().addTo(map);
  map.on('click', e => setLocation(e.latlng.lat, e.latlng.lng));
  map.on('zoomend moveend', updateRays);
  const lb = document.createElement('button');
  lb.className = 'layerbtn'; lb.textContent = 'Satellit';
  lb.onclick = e => {
    e.stopPropagation();
    tiles[state.mapKind].remove();
    state.mapKind = state.mapKind === 'osm' ? 'sat' : 'osm';
    tiles[state.mapKind].addTo(map).bringToBack();
    lb.textContent = state.mapKind === 'osm' ? 'Satellit' : 'Karte';
  };
  L.DomEvent.disableClickPropagation(lb);
  $('#tab-map').appendChild(lb);
  const rb = document.createElement('button');
  rb.className = 'layerbtn radarbtn'; rb.textContent = 'Radar';
  rb.onclick = e => { e.stopPropagation(); radarToggle(); };
  L.DomEvent.disableClickPropagation(rb);
  $('#tab-map').appendChild(rb);
  const bar = document.createElement('div');
  bar.className = 'radarbar'; bar.hidden = true;
  bar.innerHTML = '<div class="seg"><button data-k="rain" class="on">Regen</button><button data-k="cloud">Wolken</button></div>' +
    '<div class="line"><button class="play">▶</button><span class="rt">—</span><input type="range" class="rs" min="0" max="0" value="0"></div>' +
    '<div class="rl"></div>';
  L.DomEvent.disableClickPropagation(bar);
  bar.querySelectorAll('.seg button').forEach(b => { b.onclick = () => radarSet(b.dataset.k); });
  bar.querySelector('.play').onclick = radarPlay;
  bar.querySelector('.rs').oninput = e => { radarStop(); radarFrame(+e.target.value); };
  $('#tab-map').appendChild(bar);
  const lg = document.createElement('div');
  lg.className = 'legendbox';
  lg.innerHTML = '<span style="color:#ffb340">━ ━</span> Aufgang · <span style="color:#ff6b4a">━ ━</span> Untergang<br><span style="color:#ffe14a">━━</span> Sonne jetzt · <span style="color:#fff">━━</span> Mond jetzt';
  $('#tab-map').appendChild(lg);
  updateMap();
}

function emoIcon(emoji, label) {
  return L.divIcon({ className: '', html: '<div class="emo">' + emoji + (label ? '<small>' + label + '</small>' : '') + '</div>', iconSize: [60, 34], iconAnchor: [30, 17] });
}

function updateMap() {
  if (!map) return;
  if (pinMarker) pinMarker.remove();
  pinMarker = L.marker([state.lat, state.lon], {
    icon: L.divIcon({ className: '', html: '<div class="pinmark">📍</div>', iconSize: [0, 0] }), interactive: false, zIndexOffset: 1000
  }).addTo(map);
  spotLayer.clearLayers();
  state.spots.forEach(s => {
    L.circleMarker([s.lat, s.lon], { radius: 6, color: '#000', weight: 1.5, fillColor: '#fff', fillOpacity: 1 })
      .on('click', e => { L.DomEvent.stop(e); setLocation(s.lat, s.lon, s.name); }).addTo(spotLayer);
  });
  updateRays();
}

function updateRays() {
  if (!map || !rayLayer) return;
  rayLayer.clearLayers();
  const b = map.getBounds();
  const km = Math.max(0.05, (b.getNorth() - b.getSouth()) * 111 * 0.36);
  const d = getDay(state.dayKey), t = instant();
  const add = (az, color, dash, weight, scale, emoji, label, op) => {
    const end = Astro.destination(state.lat, state.lon, az, km * scale);
    L.polyline([[state.lat, state.lon], end], { color, weight, dashArray: dash, opacity: op == null ? 1 : op, interactive: false }).addTo(rayLayer);
    L.marker(end, { icon: emoIcon(emoji, label), interactive: false }).addTo(rayLayer);
  };
  const az = (date, kind) => (kind === 'moon' ? Astro.moonPosition : Astro.sunPosition)(date, state.lat, state.lon).azimuth;
  if (d.sun.sunrise) add(az(d.sun.sunrise, 'sun'), '#ffb340', '8 7', 3, 1, '🌅', TZ.time(d.sun.sunrise, state.tz));
  if (d.sun.sunset) add(az(d.sun.sunset, 'sun'), '#ff6b4a', '8 7', 3, 1, '🌇', TZ.time(d.sun.sunset, state.tz));
  if (d.moon.rise) add(az(d.moon.rise, 'moon'), '#4cd6ff', '3 7', 2, 0.85, '🌙', TZ.time(d.moon.rise, state.tz));
  if (d.moon.set) add(az(d.moon.set, 'moon'), '#9a9cff', '3 7', 2, 0.85, '💤', TZ.time(d.moon.set, state.tz));
  const sp = Astro.sunPosition(t, state.lat, state.lon), mp = Astro.moonPosition(t, state.lat, state.lon);
  add(sp.azimuth, '#ffe14a', null, 5, 1.12, '☀️', null, sp.altitude > -6 ? 1 : 0.4);
  add(mp.azimuth, '#ffffff', null, 4, 0.95, '🌙', null, mp.altitude > 0 ? 1 : 0.4);
}

/* ---------- Wolken- und Regenradar (Deutscher Wetterdienst, WMS) ---------- */
const DWD_WMS = 'https://maps.dwd.de/geoserver/dwd/wms';
const radar = { on: false, kind: 'rain', caps: null, layer: null, frames: [], idx: 0, timer: null, loaded: 0, errors: 0, warned: false };

function isoDurationMs(str) {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/.exec((str || '').trim());
  if (!m) return 0;
  return ((+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60) * 1000;
}

function parseTimes(ext, count) {
  if (!ext) return [];
  const times = [];
  ext.split(',').map(x => x.trim()).filter(Boolean).forEach(p => {
    if (p.indexOf('/') >= 0) {
      const a = p.split('/'), t0 = Date.parse(a[0]), t1 = Date.parse(a[1]), st = isoDurationMs(a[2]);
      if (!isNaN(t0) && !isNaN(t1) && st > 0) {
        const n = Math.min(count, Math.floor((t1 - t0) / st) + 1);
        for (let k = n - 1; k >= 0; k--) times.push(t1 - k * st);
      }
    } else {
      const t = Date.parse(p);
      if (!isNaN(t)) times.push(t);
    }
  });
  times.sort((x, y) => x - y);
  return times.slice(-count);
}

async function loadRadarCaps() {
  if (radar.caps) return radar.caps;
  const out = { rain: null, cloud: null };
  try {
    const r = await fetch(DWD_WMS + '?service=WMS&version=1.3.0&request=GetCapabilities');
    const xml = new DOMParser().parseFromString(await r.text(), 'text/xml');
    const layers = Array.from(xml.getElementsByTagName('Layer')).map(el => {
      const kids = Array.from(el.children);
      const nameEl = kids.find(c => c.localName === 'Name');
      if (!nameEl) return null;
      const dim = kids.find(c => (c.localName === 'Dimension' || c.localName === 'Extent') && (c.getAttribute('name') || '').toLowerCase() === 'time');
      return { name: nameEl.textContent.trim(), time: dim ? dim.textContent.trim() : null };
    }).filter(Boolean);
    const pick = res => { for (const re of res) { const f = layers.find(l => re.test(l.name)); if (f) return f; } return null; };
    out.rain = pick([/^(dwd:)?Niederschlagsradar$/i, /^(dwd:)?RX-Produkt$/i, /^(dwd:)?WX-Produkt$/i]);
    out.cloud = pick([/SAT_WELT_KOMPOSIT/i, /^(dwd:)?Satellit/i]);
  } catch (e) { /* Abfrage blockiert: Standardnamen probieren */ }
  out.rain = out.rain || { name: 'dwd:Niederschlagsradar', time: null };
  out.cloud = out.cloud || { name: 'dwd:SAT_WELT_KOMPOSIT', time: null };
  radar.caps = out;
  return out;
}

function radarStop() {
  if (radar.timer) { clearInterval(radar.timer); radar.timer = null; }
  const b = document.querySelector('.radarbar .play');
  if (b) b.textContent = '▶';
}

function radarFrame(i) {
  radar.idx = i;
  const t = radar.frames[i];
  if (radar.layer && t) radar.layer.setParams({ time: new Date(t).toISOString().replace('.000Z', 'Z') });
  const lbl = document.querySelector('.radarbar .rt'), sl = document.querySelector('.radarbar .rs');
  if (lbl) lbl.textContent = t ? TZ.time(new Date(t), state.tz) + (t > Date.now() + 120000 ? ' · Prognose' : '') : 'aktuell';
  if (sl) sl.value = i;
}

async function radarSet(kind) {
  radar.kind = kind;
  radarStop();
  if (radar.layer) { radar.layer.remove(); radar.layer = null; }
  document.querySelectorAll('.radarbar .seg button').forEach(b => b.classList.toggle('on', b.dataset.k === kind));
  const caps = await loadRadarCaps();
  if (!radar.on || radar.kind !== kind) return;
  const cap = kind === 'rain' ? caps.rain : caps.cloud;
  radar.frames = parseTimes(cap.time, kind === 'rain' ? 12 : 8);
  radar.loaded = 0; radar.errors = 0; radar.warned = false;
  const opts = { layers: cap.name, format: 'image/png', transparent: true, version: '1.3.0', opacity: kind === 'rain' ? 0.8 : 0.65,
    attribution: '© DWD' };
  if (radar.frames.length) opts.time = new Date(radar.frames[radar.frames.length - 1]).toISOString().replace('.000Z', 'Z');
  radar.layer = L.tileLayer.wms(DWD_WMS, opts);
  radar.layer.on('tileload', () => { radar.loaded++; });
  radar.layer.on('tileerror', () => {
    radar.errors++;
    if (radar.errors >= 8 && radar.loaded === 0 && !radar.warned) {
      radar.warned = true;
      toast('Radar nicht erreichbar oder Ebene „' + cap.name + '“ nicht gefunden');
    }
  });
  radar.layer.addTo(map);
  const sl = document.querySelector('.radarbar .rs');
  sl.max = Math.max(0, radar.frames.length - 1);
  sl.hidden = radar.frames.length < 2;
  document.querySelector('.radarbar .play').hidden = radar.frames.length < 2;
  radarFrame(Math.max(0, radar.frames.length - 1));
  const lg = document.querySelector('.radarbar .rl');
  lg.textContent = kind === 'rain' ? 'Blau = leichter Regen · gelb/rot = stark' : 'Weiß = Wolken (Satellit)';
}

function radarToggle() {
  radar.on = !radar.on;
  const bar = document.querySelector('.radarbar');
  bar.hidden = !radar.on;
  document.querySelector('.radarbtn').classList.toggle('on', radar.on);
  if (radar.on) radarSet(radar.kind);
  else { radarStop(); if (radar.layer) { radar.layer.remove(); radar.layer = null; } }
}

function radarPlay() {
  if (radar.timer) { radarStop(); return; }
  if (radar.frames.length < 2) return;
  document.querySelector('.radarbar .play').textContent = '⏸';
  radar.timer = setInterval(() => radarFrame((radar.idx + 1) % radar.frames.length), 650);
}

/* ---------- Ort-Dialog ---------- */
function openPlaceSheet() {
  let h = '<button class="close" id="closeSheet">✕</button><div class="sheet-title">Ort wählen</div>' +
    '<input type="search" id="q" placeholder="Ort oder Adresse suchen …" autocomplete="off" autocapitalize="off">' +
    '<div id="results"></div>' +
    '<button class="btn" id="geoBtn">📡 Mein Standort</button>' +
    '<button class="btn" id="saveSpot">⭐ Diesen Ort speichern</button><h2>Meine Orte</h2><div id="spotList"></div>' +
    '<div class="hint">Tipp: In der Karte auf eine beliebige Stelle tippen, um den Ort zu setzen.</div>';
  openSheet(h);
  renderSpotList();
  let timer = null;
  $('#q').addEventListener('input', e => {
    clearTimeout(timer);
    const v = e.target.value.trim();
    if (v.length < 2) { $('#results').innerHTML = ''; return; }
    timer = setTimeout(() => searchPlace(v), 350);
  });
}

async function searchPlace(q) {
  try {
    const r = await fetch('https://geocoding-api.open-meteo.com/v1/search?count=6&language=de&format=json&name=' + encodeURIComponent(q));
    const j = await r.json();
    const list = j.results || [];
    $('#results').innerHTML = list.length ? list.map((p, i) =>
      '<div class="res tap" data-i="' + i + '"><b>' + esc(p.name) + '</b><small>' + esc([p.admin1, p.country].filter(Boolean).join(', ')) + '</small></div>').join('')
      : '<div class="hint">Nichts gefunden.</div>';
    $('#results').querySelectorAll('.res').forEach(el => {
      el.onclick = () => {
        const p = list[+el.dataset.i];
        closeSheet();
        setLocation(p.latitude, p.longitude, p.name + (p.admin1 ? ', ' + p.admin1 : ''), true);
      };
    });
  } catch (e) { $('#results').innerHTML = '<div class="hint">Suche nicht erreichbar.</div>'; }
}

function renderSpotList() {
  const el = $('#spotList');
  if (!el) return;
  el.innerHTML = state.spots.length ? state.spots.map((s, i) =>
    '<div class="row2"><span class="lbl tap" data-go="' + i + '">⭐ ' + esc(s.name) + '</span><button class="del" data-del="' + i + '">Löschen</button></div>').join('')
    : '<div class="hint">Noch keine Orte gespeichert.</div>';
}

function useMyLocation() {
  if (!navigator.geolocation) { toast('Standort wird nicht unterstützt'); return; }
  toast('Standort wird gesucht …');
  navigator.geolocation.getCurrentPosition(p => {
    closeSheet();
    setLocation(p.coords.latitude, p.coords.longitude, null, true);
  }, () => toast('Standort nicht verfügbar. In den iPhone-Einstellungen für Safari/die App freigeben.'),
  { enableHighAccuracy: true, timeout: 12000 });
}

/* ---------- Zeitleiste ---------- */
function updateTimebar() {
  $('#dayInput').value = state.dayKey;
  $('#timeSlider').value = state.minutes;
  const hh = Math.floor(state.minutes / 60), mm = state.minutes % 60;
  $('#clock').textContent = String(Math.min(hh, 24)).padStart(2, '0') + ':' + String(state.minutes === 1440 ? 0 : mm).padStart(2, '0');
}

function onTimeChange() {
  updateTimebar();
  updateSunFast();
  updateRays();
}

function onDayChange() {
  updateTimebar();
  updateSunDay();
  updateMap();
}

/* ---------- Gesamt ---------- */
function renderAll() {
  renderHeader();
  renderForecast();
  updateTimebar();
  updateSunDay();
  updateMap();
}

function showTab(tab) {
  state.tab = tab;
  if (tab !== 'map') radarStop();
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.id === 'tab-' + tab));
  document.querySelectorAll('#tabbar button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  $('#timebar').hidden = !(tab === 'map' || tab === 'sun');
  if (tab === 'map') initMap();
  if (tab === 'sun') { updateSunDay(); }
  if (map && tab === 'map') setTimeout(() => map.invalidateSize(), 50);
}

/* ---------- Ereignisse ---------- */
document.addEventListener('click', e => {
  const t = e.target;
  if (t.closest('#closeSheet') || t.classList.contains('backdrop')) { closeSheet(); return; }
  const tb = t.closest('#tabbar button');
  if (tb) { showTab(tb.dataset.tab); return; }
  if (t.closest('#placeBtn')) { openPlaceSheet(); return; }
  if (t.closest('#refreshBtn')) { loadWeather(true); return; }
  const card = t.closest('.card.day');
  if (card) { openDay(card.dataset.day); return; }
  const toSun = t.closest('#toSun');
  if (toSun) {
    state.dayKey = toSun.dataset.day; state.userTime = true;
    const s = getDay(state.dayKey).sun;
    state.minutes = Math.round(TZ.minutesOfDay(s.sunset || s.solarNoon, state.tz));
    closeSheet(); showTab('sun'); onDayChange(); return;
  }
  if (t.closest('#geoBtn')) { useMyLocation(); return; }
  if (t.closest('#saveSpot')) {
    state.spots.push({ name: state.name, lat: state.lat, lon: state.lon });
    store.set('lp.spots', state.spots); renderSpotList(); updateMap(); toast('Ort gespeichert'); return;
  }
  const go = t.closest('[data-go]');
  if (go) { const s = state.spots[+go.dataset.go]; closeSheet(); setLocation(s.lat, s.lon, s.name, true); return; }
  const del = t.closest('[data-del]');
  if (del) { state.spots.splice(+del.dataset.del, 1); store.set('lp.spots', state.spots); renderSpotList(); updateMap(); return; }
  const row = t.closest('.row2[data-min]');
  if (row) { state.minutes = +row.dataset.min; state.userTime = true; onTimeChange(); return; }
});

$('#timeSlider').addEventListener('input', e => { state.minutes = +e.target.value; state.userTime = true; onTimeChange(); });
$('#dayInput').addEventListener('change', e => { if (e.target.value) { state.dayKey = e.target.value; state.userTime = true; onDayChange(); } });
$('#dayPrev').onclick = () => { state.dayKey = TZ.addDays(state.dayKey, -1); state.userTime = true; onDayChange(); };
$('#dayNext').onclick = () => { state.dayKey = TZ.addDays(state.dayKey, 1); state.userTime = true; onDayChange(); };
$('#nowBtn').onclick = () => { setToNow(); onDayChange(); };
window.addEventListener('resize', () => { if (state.tab === 'sun') updateSunFast(); if (map) map.invalidateSize(); });
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && state.weather && Date.now() - state.weather.fetched > 3600000) loadWeather(true);
});

/* ---------- Start ---------- */
buildSunSkeleton();
renderAll();
loadWeather(false);
if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0) {
  navigator.serviceWorker.register('sw.js').catch(() => { /* ohne Offline-Hülle weiter */ });
}
