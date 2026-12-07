/* Sonne und Mond: Port des SunCalc-Verfahrens (Genauigkeit ca. eine Minute).
   Azimut als Kompassrichtung: 0 = Nord, 90 = Ost, 180 = Süd, 270 = West. */
const Astro = (() => {
  const rad = Math.PI / 180, dayMs = 86400000, J1970 = 2440588, J2000 = 2451545;
  const e = rad * 23.4397;
  const toJulian = d => d.valueOf() / dayMs - 0.5 + J1970;
  const fromJulian = j => new Date((j + 0.5 - J1970) * dayMs);
  const toDays = d => toJulian(d) - J2000;
  const rightAscension = (l, b) => Math.atan2(Math.sin(l) * Math.cos(e) - Math.tan(b) * Math.sin(e), Math.cos(l));
  const declination = (l, b) => Math.asin(Math.sin(b) * Math.cos(e) + Math.cos(b) * Math.sin(e) * Math.sin(l));
  const azimuthS = (H, phi, dec) => Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(phi) - Math.tan(dec) * Math.cos(phi));
  const altitudeF = (H, phi, dec) => Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H));
  const siderealTime = (d, lw) => rad * (280.16 + 360.9856235 * d) - lw;
  const astroRefraction = h => { if (h < 0) h = 0; return 0.0002967 / Math.tan(h + 0.00312536 / (h + 0.08901179)); };
  const compass = az => ((az / rad + 180) % 360 + 360) % 360;

  const solarMeanAnomaly = d => rad * (357.5291 + 0.98560028 * d);
  const eclipticLongitude = M => {
    const C = rad * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M));
    return M + C + rad * 102.9372 + Math.PI;
  };
  const sunCoords = d => {
    const M = solarMeanAnomaly(d), L = eclipticLongitude(M);
    return { dec: declination(L, 0), ra: rightAscension(L, 0) };
  };

  function sunPosition(date, lat, lon) {
    const lw = rad * -lon, phi = rad * lat, d = toDays(date), c = sunCoords(d);
    const H = siderealTime(d, lw) - c.ra;
    const alt = altitudeF(H, phi, c.dec);
    return { azimuth: compass(azimuthS(H, phi, c.dec)), altitude: (alt + astroRefraction(alt)) / rad };
  }

  const J0 = 0.0009;
  const julianCycle = (d, lw) => Math.round(d - J0 - lw / (2 * Math.PI));
  const approxTransit = (Ht, lw, n) => J0 + (Ht + lw) / (2 * Math.PI) + n;
  const solarTransitJ = (ds, M, L) => J2000 + ds + 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * L);
  const hourAngle = (h, phi, d) => Math.acos((Math.sin(h) - Math.sin(phi) * Math.sin(d)) / (Math.cos(phi) * Math.cos(d)));

  /* Zeiten für den Tag, der `noon` enthält. Werte sind Date oder null (Polartag/-nacht). */
  function sunTimes(noon, lat, lon) {
    const lw = rad * -lon, phi = rad * lat, d = toDays(noon);
    const n = julianCycle(d, lw), ds = approxTransit(0, lw, n);
    const M = solarMeanAnomaly(ds), L = eclipticLongitude(M), dec = declination(L, 0);
    const Jnoon = solarTransitJ(ds, M, L);
    const pair = angle => {
      const w = hourAngle(angle * rad, phi, dec);
      if (Number.isNaN(w)) return { rise: null, set: null };
      const a = approxTransit(w, lw, n), Jset = solarTransitJ(a, M, L), Jrise = Jnoon - (Jset - Jnoon);
      return { rise: fromJulian(Jrise), set: fromJulian(Jset) };
    };
    const sun = pair(-0.833), civil = pair(-6), naut = pair(-12), astro = pair(-18), gold = pair(6), m4 = pair(-4), m8 = pair(-8);
    return {
      solarNoon: fromJulian(Jnoon),
      sunrise: sun.rise, sunset: sun.set,
      dawnCivil: civil.rise, duskCivil: civil.set,
      dawnAstro: astro.rise, duskAstro: astro.set,
      goldenMorningStart: m4.rise, goldenMorningEnd: gold.rise,
      goldenEveningStart: gold.set, goldenEveningEnd: m4.set,
      blueMorningStart: m8.rise, blueMorningEnd: m4.rise,
      blueEveningStart: m4.set, blueEveningEnd: m8.set
    };
  }

  const moonCoords = d => {
    const L = rad * (218.316 + 13.176396 * d), M = rad * (134.963 + 13.064993 * d), F = rad * (93.272 + 13.229350 * d);
    const l = L + rad * 6.289 * Math.sin(M), b = rad * 5.128 * Math.sin(F), dt = 385001 - 20905 * Math.cos(M);
    return { ra: rightAscension(l, b), dec: declination(l, b), dist: dt };
  };

  function moonPosition(date, lat, lon) {
    const lw = rad * -lon, phi = rad * lat, d = toDays(date), c = moonCoords(d);
    const H = siderealTime(d, lw) - c.ra;
    let h = altitudeF(H, phi, c.dec);
    h += astroRefraction(h);
    return { azimuth: compass(azimuthS(H, phi, c.dec)), altitude: h / rad };
  }

  function moonLight(date) {
    const d = toDays(date), s = sunCoords(d), m = moonCoords(d), sdist = 149598000;
    const phi = Math.acos(Math.sin(s.dec) * Math.sin(m.dec) + Math.cos(s.dec) * Math.cos(m.dec) * Math.cos(s.ra - m.ra));
    const inc = Math.atan2(sdist * Math.sin(phi), m.dist - sdist * Math.cos(phi));
    const angle = Math.atan2(Math.cos(s.dec) * Math.sin(s.ra - m.ra),
      Math.sin(s.dec) * Math.cos(m.dec) - Math.cos(s.dec) * Math.sin(m.dec) * Math.cos(s.ra - m.ra));
    return { fraction: (1 + Math.cos(inc)) / 2, phase: 0.5 + 0.5 * inc * (angle < 0 ? -1 : 1) / Math.PI, distance: m.dist };
  }

  /* Mondauf-/-untergang ab `start` (lokale Mitternacht) für 24 Stunden */
  function moonTimes(start, lat, lon) {
    const hc = 0.133;
    const alt = h => moonPosition(new Date(start.valueOf() + h * 3600000), lat, lon).altitude - hc;
    let h0 = alt(0), rise = null, set = null;
    for (let i = 1; i <= 24; i += 2) {
      const h1 = alt(i), h2 = alt(i + 1);
      const a = (h0 + h2) / 2 - h1, b = (h2 - h0) / 2;
      if (a !== 0) {
        const xe = -b / (2 * a), ye = (a * xe + b) * xe + h1, disc = b * b - 4 * a * h1;
        let roots = 0, x1 = 0, x2 = 0;
        if (disc >= 0) {
          const dx = Math.sqrt(disc) / (Math.abs(a) * 2);
          x1 = xe - dx; x2 = xe + dx;
          if (Math.abs(x1) <= 1) roots++;
          if (Math.abs(x2) <= 1) roots++;
          if (x1 < -1) x1 = x2;
        }
        if (roots === 1) { if (h0 < 0) rise = i + x1; else set = i + x1; }
        else if (roots === 2) { rise = i + (ye < 0 ? x2 : x1); set = i + (ye < 0 ? x1 : x2); }
      }
      if (rise !== null && set !== null) break;
      h0 = h2;
    }
    const toDate = h => (h === null ? null : new Date(start.valueOf() + h * 3600000));
    return { rise: toDate(rise), set: toDate(set) };
  }

  /* Nächster Zeitpunkt einer Mondphase (0 = Neumond, 0.5 = Vollmond) */
  function nextPhase(after, target) {
    const off = t => { let x = moonLight(t).phase - target; x -= Math.round(x); return x; };
    let t0 = after.valueOf(), f0 = off(new Date(t0));
    for (let k = 0; k < 24 * 31; k++) {
      const t1 = t0 + 3600000, f1 = off(new Date(t1));
      if (f0 < 0 && f1 >= 0 && f1 - f0 < 0.2) {
        let lo = t0, hi = t1;
        for (let i = 0; i < 20; i++) { const mid = (lo + hi) / 2; if (off(new Date(mid)) < 0) lo = mid; else hi = mid; }
        return new Date(hi);
      }
      t0 = t1; f0 = f1;
    }
    return null;
  }

  function phaseName(phase) {
    const p = phase - Math.floor(phase);
    if (p < 0.03 || p >= 0.97) return 'Neumond';
    if (p < 0.22) return 'Zunehmende Sichel';
    if (p < 0.28) return 'Erstes Viertel';
    if (p < 0.47) return 'Zunehmender Mond';
    if (p < 0.53) return 'Vollmond';
    if (p < 0.72) return 'Abnehmender Mond';
    if (p < 0.78) return 'Letztes Viertel';
    return 'Abnehmende Sichel';
  }

  function destination(lat, lon, bearing, km) {
    const R = 6371, br = bearing * rad, la1 = lat * rad, lo1 = lon * rad, dr = km / R;
    const la2 = Math.asin(Math.sin(la1) * Math.cos(dr) + Math.cos(la1) * Math.sin(dr) * Math.cos(br));
    const lo2 = lo1 + Math.atan2(Math.sin(br) * Math.sin(dr) * Math.cos(la1), Math.cos(dr) - Math.sin(la1) * Math.sin(la2));
    return [la2 / rad, lo2 / rad];
  }

  /* Fester Himmelspunkt (Rektaszension/Deklination in Grad), z. B. das Zentrum der Milchstraße */
  function starPosition(date, lat, lon, raDeg, decDeg) {
    const lw = rad * -lon, phi = rad * lat, d = toDays(date);
    const H = siderealTime(d, lw) - raDeg * rad, dec = decDeg * rad;
    const h = altitudeF(H, phi, dec);
    return { azimuth: compass(azimuthS(H, phi, dec)), altitude: (h + astroRefraction(h)) / rad };
  }
  const GC = [266.417, -29.008];   /* Zentrum der Milchstraße (Sagittarius A*) */
  const galacticCenter = (date, lat, lon) => starPosition(date, lat, lon, GC[0], GC[1]);

  /* Mindesthöhe des Zentrums: 10°, im Norden (wo es kaum höher steigt) bis 3° unter seiner Höchststand */
  function milkyWayMinAlt(lat) {
    const top = 90 - Math.abs(lat - GC[1]);
    return top < 5 ? Infinity : Math.max(2, Math.min(10, top - 3));
  }
  /* Sichtfenster des Milchstraßenzentrums in einer Nacht: astronomisch dunkel und hoch genug */
  function milkyWayWindow(from, to, lat, lon, stepMin) {
    const minAlt = milkyWayMinAlt(lat);
    if (minAlt === Infinity) return null;
    let start = null, end = null, peak = null, moonSum = 0, n = 0;
    for (let t = from; t <= to; t += (stepMin || 10) * 60000) {
      const d = new Date(t);
      if (sunPosition(d, lat, lon).altitude > -18) continue;
      const g = galacticCenter(d, lat, lon);
      if (g.altitude < minAlt) continue;
      if (start == null) start = t;
      end = t;
      if (!peak || g.altitude > peak.altitude) peak = Object.assign({ t }, g);
      const m = moonPosition(d, lat, lon);
      moonSum += m.altitude > 0 ? moonLight(d).fraction : 0; n++;
    }
    return start == null ? null : { start: new Date(start), end: new Date(end), peak, moon: n ? moonSum / n : 0 };
  }

  /* Geomagnetische Breite (Dipol-Näherung, Nordpol um 2025 bei 80,8° N / 72,7° W) */
  function geomagLat(lat, lon) {
    const pl = 80.8 * rad, pn = -72.7 * rad, la = lat * rad, lo = lon * rad;
    return Math.asin(Math.sin(la) * Math.sin(pl) + Math.cos(la) * Math.cos(pl) * Math.cos(lo - pn)) / rad;
  }

  const dirs = ['N', 'NNO', 'NO', 'ONO', 'O', 'OSO', 'SO', 'SSO', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  const compassName = az => dirs[Math.floor(az / 22.5 + 0.5) % 16];

  return { sunPosition, sunTimes, moonPosition, moonLight, moonTimes, nextPhase, phaseName, destination, compassName,
    starPosition, galacticCenter, milkyWayWindow, milkyWayMinAlt, geomagLat };
})();
