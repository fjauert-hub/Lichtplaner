/* Symbol-Icons im Stil von SF Symbols (24er-Raster, Linien mit runden Enden) */
const Icons = (() => {
  const P = {
    sunrise: '<path d="M3 18h18M7 18a5 5 0 0 1 10 0M12 3v6M9.5 5.5 12 3l2.5 2.5M4.9 11.9l1.4 1.4M19.1 11.9l-1.4 1.4M8 21h8"/>',
    sunset: '<path d="M3 18h18M7 18a5 5 0 0 1 10 0M12 3v6M9.5 6.5 12 9l2.5-2.5M4.9 11.9l1.4 1.4M19.1 11.9l-1.4 1.4M8 21h8"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
    moon: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
    moonrise: '<path d="M3 18h18M8 21h8M15.5 17.5a4.5 4.5 0 1 1-6.2-5.5 3.6 3.6 0 0 0 6.2 5.5zM18 4v5M16 6l2-2 2 2"/>',
    moonset: '<path d="M3 18h18M8 21h8M15.5 17.5a4.5 4.5 0 1 1-6.2-5.5 3.6 3.6 0 0 0 6.2 5.5zM18 4v5M16 7l2 2 2-2"/>',
    sparkles: '<path d="M10 3.5l1.7 4.8 4.8 1.7-4.8 1.7L10 16.5l-1.7-4.8L3.5 10l4.8-1.7zM18 14l.8 2.2 2.2.8-2.2.8L18 20l-.8-2.2L15 17l2.2-.8z"/>',
    thermo: '<path d="M14 14.76V4.5a2 2 0 0 0-4 0v10.26a4 4 0 1 0 4 0z"/><path d="M12 17.5V9"/>',
    wind: '<path d="M3 8.5h10a3 3 0 1 0-3-3M3 12.5h15a3 3 0 1 1-3 3M3 16.5h7"/>',
    drop: '<path d="M12 3.2s6 6.4 6 10.8a6 6 0 0 1-12 0c0-4.4 6-10.8 6-10.8z"/>',
    eye: '<path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    humidity: '<path d="M12 3.2s6 6.4 6 10.8a6 6 0 0 1-12 0c0-4.4 6-10.8 6-10.8z"/><path d="M9.5 15.5l5-5M9.8 11.2h.01M14.2 15.3h.01"/>',
    cloud: '<path d="M7 19h10.5a4 4 0 0 0 .5-7.97A6 6 0 0 0 6.4 11.1 4 4 0 0 0 7 19z"/>',
    cloudSun: '<path d="M8.5 3v1.3M3.3 5.3l.9.9M13.7 5.3l-.9.9M2 10.5h1.3"/><path d="M5.6 12.8A4 4 0 1 1 12.3 8"/><path d="M9 20.5h9a3.5 3.5 0 0 0 .4-7 5.2 5.2 0 0 0-9.9 1.1A3 3 0 0 0 9 20.5z"/>',
    cloudRain: '<path d="M7 15h10.5a4 4 0 0 0 .5-7.97A6 6 0 0 0 6.4 7.1 4 4 0 0 0 7 15z"/><path d="M8 18l-1 2.5M12.5 18l-1 2.5M17 18l-1 2.5"/>',
    cloudMoon: '<path d="M13.5 3.6A4.6 4.6 0 0 0 9 9.4a4.6 4.6 0 0 0 6.4 2"/><path d="M8 20.5h9.5a3.5 3.5 0 0 0 .4-7 5.2 5.2 0 0 0-9.9 1.1A3 3 0 0 0 8 20.5z"/>',
    fog: '<path d="M6.5 12.5h11a3.5 3.5 0 0 0 .3-7A5.5 5.5 0 0 0 7.2 7.2 2.7 2.7 0 0 0 6.5 12.5z"/><path d="M3.5 16h17M5.5 19.5h13"/>',
    snow: '<path d="M7 14.5h10.5a4 4 0 0 0 .5-7.97A6 6 0 0 0 6.4 6.6 4 4 0 0 0 7 14.5z"/><path d="M8 18h.01M12 18h.01M16 18h.01M10 21h.01M14 21h.01" stroke-width="2.6"/>',
    bolt: '<path d="M7 14h10.5a4 4 0 0 0 .5-7.97A6 6 0 0 0 6.4 6.1 4 4 0 0 0 7 14z"/><path d="M12.5 15.5 10.5 19h3l-2 3.5"/>',
    galaxy: '<ellipse cx="12" cy="12" rx="9.5" ry="3.6" transform="rotate(-25 12 12)"/><circle cx="12" cy="12" r="1.8" fill="currentColor"/><path d="M5 4.5h.01M19 18.5h.01M18.5 5h.01M4.5 18h.01" stroke-width="2.4"/>',
    aurora: '<path d="M3 20.5h18"/><path d="M4.5 17c1-5 2.2-9.5 4-12.5M9 17c.6-4.4 1.6-8 3.2-10.6M13.5 17c.5-3.5 1.4-6.3 2.8-8.4M18 17c.4-2.4 1-4.4 2-6"/>',
    navArrow: '<path d="M12 3.5 18 20l-6-3.6L6 20z" fill="currentColor"/>',
    lightSoft: '<circle cx="12" cy="12" r="4.5"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2" opacity=".5"/><path d="M5 18c2-1.5 4.5-2 7-2s5 .5 7 2" />',
    map: '<path d="M9 4 3.5 6.2v13.6L9 17.6l6 2.4 5.5-2.2V4.2L15 6.4z"/><path d="M9 4v13.6M15 6.4V20"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"/>',
    sunHorizon: '<path d="M2.5 17h19M7 17a5 5 0 0 1 10 0M12 5v2.5M5.6 8.6l1.6 1.6M18.4 8.6l-1.6 1.6M2.5 13H4M20 13h1.5M7 20.5h10"/>',
    location: '<path d="M20.5 3.5 3.5 10.8l7.2 2.5 2.5 7.2z" fill="currentColor"/>',
    pin: '<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
    star: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>',
    starFill: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" fill="currentColor"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.3-4.3"/>',
    xmark: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
    chevDown: '<path d="M7 10l5 5 5-5"/>',
    chevLeft: '<path d="M14.5 6l-6 6 6 6"/>',
    chevRight: '<path d="M9.5 6l6 6-6 6"/>',
    refresh: '<path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4.5v4h-4"/>',
    play: '<path d="M8 5.2v13.6a.6.6 0 0 0 .9.5l10.6-6.8a.6.6 0 0 0 0-1L8.9 4.7a.6.6 0 0 0-.9.5z" fill="currentColor"/>',
    pause: '<rect x="6.5" y="5" width="3.6" height="14" rx="1" fill="currentColor"/><rect x="13.9" y="5" width="3.6" height="14" rx="1" fill="currentColor"/>',
    trash: '<path d="M4 7h16M9.5 7V4.5h5V7M6 7l1 13h10l1-13M10 11v5.5M14 11v5.5"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    blueHour: '<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/>',
    goldenHour: '<circle cx="12" cy="12" r="4.5" fill="currentColor"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
    noon: '<circle cx="12" cy="13" r="4"/><path d="M12 2.5v4M9.8 4.7 12 2.5l2.2 2.2M4 13h2M18 13h2M6.3 18.7l1.4-1.4M17.7 18.7l-1.4-1.4"/>',
    fullMoon: '<circle cx="12" cy="12" r="8" fill="currentColor"/>',
    newMoon: '<circle cx="12" cy="12" r="8"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.6h.01"/>',
    calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
    camera: '<path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h1.8l1.5-2h4.4l1.5 2h1.8A2.5 2.5 0 0 1 20 8.5v9a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5z"/><circle cx="12" cy="13" r="3.5"/>'
  };

  function svg(name, cls) {
    return '<svg class="ic' + (cls ? ' ' + cls : '') + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" ' +
      'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (P[name] || '') + '</svg>';
  }

  /* Mondphase als kleines Symbol (beleuchteter Teil gefüllt) */
  function moon(phase, size) {
    const p = phase - Math.floor(phase);
    const r = 9, cx = 12, cy = 12;
    const k = Math.cos(2 * Math.PI * p);
    const waxing = p < 0.5;
    const rx = Math.max(0.01, Math.abs(k) * r).toFixed(2);
    const outer = waxing ? 1 : 0;
    const term = waxing ? (k > 0 ? 0 : 1) : (k > 0 ? 1 : 0);
    const d = 'M' + cx + ' ' + (cy - r) + 'A' + r + ' ' + r + ' 0 0 ' + outer + ' ' + cx + ' ' + (cy + r) +
      'A' + rx + ' ' + r + ' 0 0 ' + term + ' ' + cx + ' ' + (cy - r) + 'z';
    return '<svg class="moonic" width="' + (size || 16) + '" height="' + (size || 16) + '" viewBox="0 0 24 24" aria-hidden="true">' +
      '<circle cx="12" cy="12" r="9" class="moon-dark"/><path d="' + d + '" class="moon-lit"/>' +
      '<circle cx="12" cy="12" r="9" fill="none" class="moon-rim"/></svg>';
  }

  /* data-icon-Attribute im statischen HTML füllen */
  function hydrate(root) {
    (root || document).querySelectorAll('[data-icon]').forEach(el => {
      if (!el.firstElementChild || !el.firstElementChild.classList.contains('ic')) el.insertAdjacentHTML('afterbegin', svg(el.dataset.icon));
    });
  }

  return { svg, moon, hydrate };
})();
