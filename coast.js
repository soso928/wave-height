// Coastline lookup and fetch-limited wave growth.
// coast.bin is Natural Earth 1:10m land, delta-encoded (see README). Public domain.
'use strict';
const Coast = (() => {
  const bins = new Map();
  let ready = false, failed = false;
  const key = (lat, lon) => (Math.floor(lat) + 90) * 360 + ((Math.floor(lon) % 360) + 360) % 360;
  function put(k, seg){ let a = bins.get(k); if (!a) bins.set(k, a = []); a.push(seg); }
  function add(x1, y1, x2, y2){
    if (Math.abs(x2 - x1) > 180) return;                               // edge that wraps the antimeridian
    if (Math.abs(x1) > 179.99 && Math.abs(x2) > 179.99) return;        // artificial cut along 180 degrees, not a coast
    const seg = [x1, y1, x2, y2];
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1)) / 0.5));
    let last = -1;
    for (let i = 0; i <= n; i++) {
      const k = key(y1 + (y2 - y1) * i / n, x1 + (x2 - x1) * i / n);
      if (k !== last) { put(k, seg); last = k; }
    }
  }
  function parse(buf){
    const dv = new DataView(buf); let o = 0;
    const rings = dv.getUint32(o, true); o += 4;
    for (let r = 0; r < rings; r++) {
      const m = dv.getUint32(o, true); o += 4;
      let x = dv.getInt32(o, true); o += 4;
      let y = dv.getInt32(o, true); o += 4;
      for (let i = 1; i < m; i++) {
        const nx = x + dv.getInt16(o, true); o += 2;
        const ny = y + dv.getInt16(o, true); o += 2;
        add(x / 1e4, y / 1e4, nx / 1e4, ny / 1e4);
        x = nx; y = ny;
      }
    }
    ready = true;
  }
  async function load(url){
    try { const r = await fetch(url); if (!r.ok) throw new Error('HTTP ' + r.status); parse(await r.arrayBuffer()); }
    catch (e) { failed = true; throw e; }
  }
  // Coast segments near a point, in local east/north kilometres.
  function local(lat, lon, maxKm){
    const kx = 111.32 * Math.cos(lat * Math.PI / 180), ky = 110.57;
    const dLat = maxKm / ky, dLon = Math.min(180, maxKm / Math.max(kx, 1));
    const out = [], seen = new Set();
    for (let la = Math.floor(lat - dLat); la <= Math.floor(lat + dLat); la++) {
      if (la < -90 || la > 89) continue;
      for (let lo = Math.floor(lon - dLon); lo <= Math.floor(lon + dLon); lo++) {
        const a = bins.get(key(la, lo)); if (!a) continue;
        for (const s of a) {
          if (seen.has(s)) continue; seen.add(s);
          out.push(((s[0] - lon + 540) % 360 - 180) * kx, (s[1] - lat) * ky, ((s[2] - lon + 540) % 360 - 180) * kx, (s[3] - lat) * ky);
        }
      }
    }
    return out;
  }
  // Distance in km along a bearing to the first coast segment, or Infinity.
  function ray(segs, bearing){
    const b = bearing * Math.PI / 180, dx = Math.sin(b), dy = Math.cos(b);
    let best = Infinity;
    for (let i = 0; i < segs.length; i += 4) {
      const px = segs[i], py = segs[i+1], rx = segs[i+2] - px, ry = segs[i+3] - py;
      const den = dx * ry - dy * rx;
      if (Math.abs(den) < 1e-12) continue;
      const t = (px * ry - py * rx) / den;
      if (t <= 0 || t >= best) continue;
      const s = (px * dy - py * dx) / den;
      if (s >= 0 && s <= 1) best = t;
    }
    return best;
  }
  // Fetch looking toward `fromDeg` (where the wind or swell comes from).
  // Mean of rays every 3 degrees across +/-12 degrees, as in the Shore Protection Manual (1984).
  function fetchKm(lat, lon, fromDeg, maxKm = 300, half = 12, step = 3){
    if (!ready) return null;
    const segs = local(lat, lon, maxKm), rays = [];
    for (let d = -half; d <= half; d += step) rays.push(Math.min(maxKm, ray(segs, fromDeg + d)));
    const mean = rays.reduce((a, v) => a + v, 0) / rays.length;
    return {mean, centre: rays[(rays.length - 1) / 2], open: rays.every(v => v >= maxKm), maxKm};
  }
  // Fetch-limited growth, Coastal Engineering Manual II-2 (eqs II-2-36 to II-2-38), steady wind.
  function growth(u10, fetchKmValue){
    const g = 9.81, cd = 0.001 * (1.1 + 0.035 * u10), us = u10 * Math.sqrt(cd);
    if (!(us > 0)) return {H: 0, Tp: 0, full: false};
    const xh = g * fetchKmValue * 1000 / (us * us);
    const h = 0.0413 * Math.sqrt(xh), t = 0.751 * Math.cbrt(xh);
    return {H: us * us / g * Math.min(h, 211.5), Tp: us / g * Math.min(t, 239.8), full: h >= 211.5};
  }
  // Point reached after `km` along a bearing (local flat approximation).
  function reach(lat, lon, bearing, km){
    const b = bearing * Math.PI / 180;
    return [lat + km * Math.cos(b) / 110.57, lon + km * Math.sin(b) / (111.32 * Math.cos(lat * Math.PI / 180))];
  }
  return {load, parse, fetchKm, growth, reach, get ready(){ return ready; }, get failed(){ return failed; }};
})();
if (typeof module !== 'undefined') module.exports = Coast;
