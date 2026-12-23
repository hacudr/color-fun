// Splits a line-art page into its enclosed regions, and paints them.
//
//   node tools/seg.js overlay <slug>    numbered regions, for choosing colours (build/<slug>-a.png, -b.png)
//   node tools/seg.js build <slug>|all  coloured page, line art and thumbnails from tools/spec/<slug>.txt
//
// The pages are listed in tools/sources.json (slug -> original file).
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const PALETTE = require('./palette');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, '..', 'minnie and friends');
const sources = JSON.parse(fs.readFileSync(path.join(__dirname, 'sources.json'), 'utf8'));

const DARK = 165; // darker than this is a line
const SMALL = 40; // regions smaller than this are only specks between lines

// The picture inside a one-page PDF (a single JPEG), brought down to the size of
// the other pages.
const PDF_W = 1250, PDF_H = 1666;
function decodePdf(file) {
  const b = fs.readFileSync(file);
  const d = b.indexOf('/DCTDecode');
  let s = d < 0 ? -1 : b.indexOf('stream', d);
  if (s < 0) throw new Error(`no JPEG in ${file}`);
  s += 6; if (b[s] === 13) s++; if (b[s] === 10) s++;
  const jpeg = b.subarray(s, b.indexOf('endstream', s));
  const g = execFileSync('ffmpeg', ['-v', 'error', '-f', 'mjpeg', '-i', '-', '-frames:v', '1', '-vf', `scale=${PDF_W}:${PDF_H}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { input: jpeg, maxBuffer: 1 << 28 });
  return { w: PDF_W, h: PDF_H, g, margin: 0 };
}

function decode(file) {
  if (/\.pdf$/i.test(file)) return decodePdf(file);
  const info = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file]).toString().trim();
  const [w, h] = info.split(',').map(Number);
  const g = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 28 });
  return { w, h, g };
}

function encode(buf, w, h, fmt, out, extra = []) {
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', fmt, '-s', `${w}x${h}`, '-i', '-', ...extra, out], { input: buf, maxBuffer: 1 << 28 });
}

// Crops to the page's drawn frame, leaving out the site's name printed under it.
// on these the drawing ends in shapes, not lines, where the name sits: nothing to carry on
const ENDS_THERE = new Set(['ariel-jack-o-lantern']);
function crop(img, slug) {
  const { w, h, g } = img;
  const rowDark = (y) => { let n = 0; for (let x = 0; x < w; x++) if (g[y * w + x] < DARK) n++; return n; };
  // The site's name sits in a gap in the frame's bottom line: white it out and
  // draw the line on through.
  let yb = -1;
  for (let y = h - 1; y > h * 0.85; y--) if (rowDark(y) > w * 0.4) { yb = y; break; }
  if (yb > 0) {
    let ys = yb;
    while (ys > 0 && rowDark(ys - 1) > w * 0.4) ys--;
    const ym = (ys + yb) >> 1;
    const dark = (x) => g[ym * w + x] < DARK;
    let xs = -1;
    for (let x = Math.round(w * 0.3); x < w - 4; x++) if (!dark(x) && !dark(x + 1) && !dark(x + 2) && !dark(x + 3)) { xs = x; break; }
    let xr = w - 1;
    while (xr > w * 0.5 && !dark(xr)) xr--; // the frame's right side
    let xe = -1;
    for (let x = xr; x > xs; x--) if (!dark(x)) { xe = x; break; }
    if (xs > 0 && xe > xs && xe - xs < w * 0.6) {
      const pdf = img.margin === 0; // those pages keep the older, taller cut they were coloured with
      const y0 = Math.max(0, Math.round(ym - w * (pdf ? 0.03 : w < 1000 ? 0.026 : 0.019))); // just above the letters
      // lines of the drawing that stop at the name are carried on to the frame, at their own slant
      const runs = (y) => { const r = []; for (let x = xs; x <= xe; x++) if (dark2(x, y)) { let e = x; while (e < xe && dark2(e + 1, y)) e++; r.push([x, e]); x = e; } return r; };
      const dark2 = (x, y) => g[y * w + x] < DARK;
      const ends = [];
      if (!pdf && !ENDS_THERE.has(slug)) for (const [a, b] of runs(y0 - 1)) {
        if (b - a > w * 0.012) continue; // a line lying along the edge, not running into it
        const up = runs(y0 - 9).filter(([c, d]) => d >= a - 10 && c <= b + 10);
        const c = (a + b) / 2, slant = up.length === 1 ? Math.max(-1.2, Math.min(1.2, (c - (up[0][0] + up[0][1]) / 2) / 8)) : 0;
        ends.push({ c, half: (b - a) / 2, slant });
      }
      for (let y = y0; y < h; y++) for (let x = xs; x <= xe; x++) g[y * w + x] = 255;
      for (const { c, half, slant } of ends) for (let y = y0; y < ys; y++) {
        const m = c + slant * (y - y0 + 1);
        for (let x = Math.round(m - half); x <= Math.round(m + half); x++) if (x >= xs && x <= xe) g[y * w + x] = 0;
      }
      for (let y = ys; y <= yb; y++) for (let x = xs - 2; x <= xe + 2; x++) g[y * w + x] = g[y * w + xs - 3];
    }
  }
  const colDark = (x) => { let n = 0; for (let y = 0; y < h; y++) if (g[y * w + x] < DARK) n++; return n; };
  let top = 0, bottom = h - 1, left = 0, right = w - 1;
  for (let y = 0; y < h * 0.12; y++) if (rowDark(y) > w * 0.5) { top = y; break; }
  for (let y = h - 1; y > h * 0.85; y--) if (rowDark(y) > w * 0.5) { bottom = y; break; }
  for (let x = 0; x < w * 0.12; x++) if (colDark(x) > h * 0.5) { left = x; break; }
  for (let x = w - 1; x > w * 0.88; x--) if (colDark(x) > h * 0.5) { right = x; break; }
  const m = img.margin ?? 2; // white kept outside the frame; none for the PDFs, or colour shows there
  top = Math.max(0, top - m); left = Math.max(0, left - m);
  bottom = Math.min(h - 1, bottom + m); right = Math.min(w - 1, right + m);
  const nw = right - left + 1, nh = bottom - top + 1;
  const ng = Buffer.alloc(nw * nh);
  for (let y = 0; y < nh; y++) g.copy(ng, y * nw, (y + top) * w + left, (y + top) * w + left + nw);
  // white outside the frame's rounded corners, and anything left of the site's name
  return { w: nw, h: nh, g: ng, margin: m };
}

function segment(img, walls = []) {
  const { w, h, g } = img;
  const N = w * h;
  // lines, thickened by a pixel so that hairline gaps do not join two regions
  const line = new Uint8Array(N);
  for (let i = 0; i < N; i++) if (g[i] < DARK) line[i] = 1;
  const wall = new Uint8Array(N);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!line[y * w + x]) continue;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const X = x + dx, Y = y + dy;
      if (X >= 0 && Y >= 0 && X < w && Y < h) wall[Y * w + X] = 1;
    }
  }
  // the page's edge counts as a wall
  for (let x = 0; x < w; x++) wall[x] = wall[(h - 1) * w + x] = 1;
  for (let y = 0; y < h; y++) wall[y * w] = wall[y * w + w - 1] = 1;

  const label = new Int32Array(N);
  const areas = [0];
  const stack = new Int32Array(N);
  let next = 1;
  for (let s = 0; s < N; s++) {
    if (wall[s] || label[s]) continue;
    let sp = 0, area = 0;
    stack[sp++] = s; label[s] = next;
    while (sp) {
      const p = stack[--sp]; area++;
      const x = p % w;
      if (x > 0 && !wall[p - 1] && !label[p - 1]) { label[p - 1] = next; stack[sp++] = p - 1; }
      if (x < w - 1 && !wall[p + 1] && !label[p + 1]) { label[p + 1] = next; stack[sp++] = p + 1; }
      if (p >= w && !wall[p - w] && !label[p - w]) { label[p - w] = next; stack[sp++] = p - w; }
      if (p < N - w && !wall[p + w] && !label[p + w]) { label[p + w] = next; stack[sp++] = p + w; }
    }
    areas.push(area); next++;
  }
  // specks go back to the lines
  for (let i = 0; i < N; i++) if (label[i] && areas[label[i]] < SMALL) label[i] = 0;

  // a spec's walls cut a region in two where the drawing leaves a gap. Only that
  // region is cut; its largest part keeps the number and the rest get new ones.
  for (const id of new Set(walls.map((v) => v.region))) {
    for (const { region, line: pts } of walls) {
      if (region !== id) continue;
      for (let k = 1; k < pts.length; k++) {
        const [xa, ya] = pts[k - 1], [xb, yb] = pts[k];
        const n = Math.max(Math.abs(xb - xa), Math.abs(yb - ya), 1);
        for (let t = 0; t <= n; t++) {
          const cx = Math.round(xa + ((xb - xa) * t) / n), cy = Math.round(ya + ((yb - ya) * t) / n);
          for (let y = cy - 1; y <= cy + 1; y++) for (let x = cx - 1; x <= cx + 1; x++) {
            if (x >= 0 && y >= 0 && x < w && y < h && label[y * w + x] === id) label[y * w + x] = 0;
          }
        }
      }
    }
    const parts = [];
    for (let s = 0; s < N; s++) {
      if (label[s] !== id) continue;
      const px = [s]; label[s] = -1;
      for (let q = 0; q < px.length; q++) {
        const p = px[q], x = p % w;
        for (const n of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) if (n >= 0 && n < N && label[n] === id) { label[n] = -1; px.push(n); }
      }
      parts.push(px);
    }
    parts.sort((a, b) => b.length - a.length);
    parts.forEach((px, k) => { const l = k === 0 ? id : px.length < SMALL ? 0 : next++; for (const p of px) label[p] = l; });
  }

  // poles: the point of each region farthest from its edge, for its number
  const dist = new Float32Array(N);
  for (let i = 0; i < N; i++) dist[i] = label[i] ? 1e9 : 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x; if (!dist[i]) continue;
    let d = dist[i];
    if (x > 0) d = Math.min(d, dist[i - 1] + 1);
    if (y > 0) d = Math.min(d, dist[i - w] + 1);
    if (x > 0 && y > 0) d = Math.min(d, dist[i - w - 1] + 1.414);
    if (x < w - 1 && y > 0) d = Math.min(d, dist[i - w + 1] + 1.414);
    dist[i] = d;
  }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
    const i = y * w + x; if (!dist[i]) continue;
    let d = dist[i];
    if (x < w - 1) d = Math.min(d, dist[i + 1] + 1);
    if (y < h - 1) d = Math.min(d, dist[i + w] + 1);
    if (x < w - 1 && y < h - 1) d = Math.min(d, dist[i + w + 1] + 1.414);
    if (x > 0 && y < h - 1) d = Math.min(d, dist[i + w - 1] + 1.414);
    dist[i] = d;
  }
  const pole = new Map();
  for (let i = 0; i < N; i++) {
    const l = label[i]; if (!l) continue;
    const b = pole.get(l);
    if (!b || dist[i] > b.d) pole.set(l, { d: dist[i], x: i % w, y: (i / w) | 0 });
  }

  // every other pixel, lines included, joins the region that is easiest to reach:
  // a dark pixel costs far more to cross than a light one, so a sliver beside an
  // outline goes to the hair behind a thin strand line, not to the sky outside
  const full = label.slice();
  const cost = new Int32Array(N).fill(0x7fffffff);
  const buckets = [[]];
  for (let i = 0; i < N; i++) if (full[i]) { cost[i] = 0; buckets[0].push(i); }
  for (let c = 0; c < buckets.length; c++) {
    const b = buckets[c]; if (!b) continue;
    for (let q = 0; q < b.length; q++) {
      const p = b[q]; if (cost[p] !== c) continue;
      const x = p % w;
      for (const n of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) {
        if (n < 0 || n >= N) continue;
        const d = c + 1 + Math.round((255 - g[n]) / 12);
        if (d < cost[n]) { cost[n] = d; full[n] = full[p]; (buckets[d] = buckets[d] || []).push(n); }
      }
    }
    buckets[c] = null;
  }
  // which regions touch, and by how much
  const touch = new Map();
  const bump = (a, b) => {
    if (a === b) return;
    let m = touch.get(a); if (!m) touch.set(a, (m = new Map()));
    m.set(b, (m.get(b) || 0) + 1);
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (x < w - 1) { bump(full[i], full[i + 1]); bump(full[i + 1], full[i]); }
    if (y < h - 1) { bump(full[i], full[i + w]); bump(full[i + w], full[i]); }
  }
  const realArea = new Map();
  for (let i = 0; i < N; i++) if (label[i]) realArea.set(label[i], (realArea.get(label[i]) || 0) + 1);
  return { label, full, pole, touch, area: realArea };
}

/* ---------- numbered overlay ---------- */

const FONT = {
  0: ['111', '101', '101', '101', '111'], 1: ['010', '110', '010', '010', '111'], 2: ['111', '001', '111', '100', '111'],
  3: ['111', '001', '111', '001', '111'], 4: ['101', '101', '111', '001', '001'], 5: ['111', '100', '111', '001', '111'],
  6: ['111', '100', '111', '101', '111'], 7: ['111', '001', '010', '010', '010'], 8: ['111', '101', '111', '101', '111'],
  9: ['111', '101', '111', '001', '111'],
};

function hue(n) {
  // a steady, light colour for each region number
  const a = (n * 137.508) % 360;
  const c = (k) => { const v = (k + a / 30) % 12; return 0.5 - 0.5 * Math.max(-1, Math.min(v - 3, 9 - v, 1)); };
  return [c(0), c(8), c(4)].map((v) => Math.round(150 + 105 * (1 - v)));
}

function overlay(slug, minArea) {
  const img = crop(decode(path.join(SRC, sources[slug])), slug);
  const seg = segment(img);
  const { w, h, g } = img;
  const out = Buffer.alloc(w * h * 3);
  for (let i = 0; i < w * h; i++) {
    const [r, gg, b] = seg.label[i] ? hue(seg.label[i]) : [255, 255, 255];
    const k = g[i] / 255;
    out[i * 3] = r * k; out[i * 3 + 1] = gg * k; out[i * 3 + 2] = b * k;
  }
  const S = 3;
  const put = (x, y, rgb) => { if (x >= 0 && y >= 0 && x < w && y < h) { const i = (y * w + x) * 3; out[i] = rgb[0]; out[i + 1] = rgb[1]; out[i + 2] = rgb[2]; } };
  const text = (str, cx, cy) => {
    const tw = str.length * 4 * S - S, th = 5 * S;
    const x0 = Math.round(cx - tw / 2), y0 = Math.round(cy - th / 2);
    for (let y = -2; y < th + 2; y++) for (let x = -2; x < tw + 2; x++) put(x0 + x, y0 + y, [255, 255, 255]);
    [...str].forEach((ch, k) => FONT[ch].forEach((row, ry) => [...row].forEach((bit, rx) => {
      if (bit === '1') for (let a = 0; a < S; a++) for (let b = 0; b < S; b++) put(x0 + k * 4 * S + rx * S + b, y0 + ry * S + a, [200, 0, 0]);
    })));
  };
  let shown = 0;
  for (const [l, p] of seg.pole) if (seg.area.get(l) >= minArea) { text(String(l), p.x, p.y); shown++; }
  const half = Math.ceil(h / 2) + 40;
  const top = out.subarray(0, half * w * 3);
  const bottom = out.subarray((h - half) * w * 3);
  encode(Buffer.from(top), w, half, 'rgb24', path.join(ROOT, 'build', `${slug}-a.png`));
  encode(Buffer.from(bottom), w, half, 'rgb24', path.join(ROOT, 'build', `${slug}-b.png`));
  console.log(`${slug}: ${seg.pole.size} regions, ${shown} numbered (>= ${minArea} px), ${w}x${h}; halves overlap 80 px, b starts at y=${h - half}`);
}

/* ---------- colouring ---------- */

function hex(c) {
  const v = PALETTE[c] || c;
  if (!/^#[0-9a-f]{6}$/i.test(v)) throw new Error(`unknown colour "${c}"`);
  return [1, 3, 5].map((k) => parseInt(v.slice(k, k + 2), 16));
}

// spec: one line per colour, "name 12 15 18", plus "default name"
function readSpec(slug) {
  const text = fs.readFileSync(path.join(__dirname, 'spec', `${slug}.txt`), 'utf8');
  const colour = new Map();
  const islands = [];
  const patches = [];
  const fills = [];
  const walls = [];
  const points = [];
  let fallback = 'white';
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\/\/.*$/, '').trim();
    if (!line) continue;
    const [name, ...ids] = line.split(/\s+/);
    // "wall 3 10,20 60,25 ...": cuts region 3 along that line, where the drawing leaves a gap
    if (name === 'wall') { walls.push({ region: +ids[0], line: ids.slice(1).map((p) => p.split(',').map(Number)) }); continue; }
    // "at tree 85,900 ...": colours whatever region lies at each point
    if (name === 'at') { hex(ids[0]); for (const p of ids.slice(1)) points.push({ name: ids[0], at: p.split(',').map(Number) }); continue; }
    if (name === 'default') { fallback = ids[0]; continue; }
    // "islands white 3 7": uncoloured regions that lie mostly against 3 or 7 are white
    // "patch red 3 10,10 40,10 40,40": pixels of region 3 inside that outline are red,
    // for an outline with a gap that let two parts run together; "patch red * ..." takes every pixel inside
    if (name === 'patch') { hex(ids[0]); patches.push({ name: ids[0], region: ids[1] === '*' ? null : +ids[1], poly: ids.slice(2).map((p) => p.split(',').map(Number)) }); continue; }
    // "oval brown 415,408,13,14 ...": everything inside an oval (an iris): centre x,y and radii
    if (name === 'oval') {
      hex(ids[0]);
      for (const o of ids.slice(1)) {
        const [x, y, a, b = a] = o.split(',').map(Number);
        patches.push({ name: ids[0], region: null, poly: Array.from({ length: 24 }, (_, i) => [x + a * Math.cos((i * Math.PI) / 12), y + b * Math.sin((i * Math.PI) / 12)]) });
      }
      continue;
    }
    // "flower 268,320,13 ...": a small white flower with a yellow centre, drawn inside that
    // circle: whatever the circle's rim cannot reach without crossing a line
    if (name === 'flower') { for (const o of ids) patches.push({ flower: o.split(',').map(Number) }); continue; }
    // "fill white 287,173 240,180": a paint bucket, for parts too small to be
    // regions of their own (eyes, lips): fills within the drawn lines from each point
    if (name === 'fill') { hex(ids[0]); for (const p of ids.slice(1)) fills.push({ name: ids[0], at: p.split(',').map(Number) }); continue; }
    if (name === 'islands') { hex(ids[0]); islands.push({ name: ids[0], around: new Set(ids.slice(1).map(Number)) }); continue; }
    hex(name);
    for (const id of ids) {
      const m = id.match(/^(\d+)-(\d+)$/);
      if (m) for (let k = +m[1]; k <= +m[2]; k++) colour.set(k, name);
      else colour.set(+id, name);
    }
  }
  return { colour, fallback, islands, patches, fills, walls, points };
}

// The page's regions, as the editor and the builder both see them
function load(slug) {
  const img = crop(decode(path.join(SRC, sources[slug])), slug);
  const walls = fs.existsSync(path.join(__dirname, 'spec', `${slug}.txt`)) ? readSpec(slug).walls : [];
  return { img, seg: segment(img, walls) };
}

// Works out every region's colour from the spec: those named in it, then the
// islands, then each of the rest from its neighbour. `chosen` holds the regions
// the spec names itself; the rest were guessed. `over` is the patches' pixels.
function resolve(slug, img, seg) {
  const { colour, fallback, islands, patches, fills, points } = readSpec(slug);
  const named = new Map();
  for (const { name, at: [x, y] } of points) {
    const l = seg.full[y * img.w + x];
    if (named.has(l) && named.get(l) !== name) console.warn(`${slug}: ${x},${y} should be ${name} but its region ${l} is ${named.get(l)}: a gap is still open`);
    named.set(l, name); colour.set(l, name);
  }
  // outside the frame's rounded corners the PDFs' pages stay white
  if (img.margin === 0) for (const i of [0, img.w - 1, (img.h - 1) * img.w, img.h * img.w - 1]) if (!colour.has(seg.full[i])) colour.set(seg.full[i], 'white');
  const chosen = new Set(colour.keys());
  const all0 = [...seg.pole.keys()];
  // an island may be made of several parts (a lantern's top and bottom), so
  // parts already made islands count as surroundings for the rest
  for (const { name, around } of islands) {
    const made = new Set();
    for (let pass = 0; pass < 4; pass++) for (const l of all0) {
      if (colour.has(l) || around.has(l)) continue;
      let inside = 0, edge = 0, loose = 0;
      for (const [n, k] of seg.touch.get(l) || []) {
        edge += k;
        if (around.has(n) || made.has(n)) inside += k;
        else if (!colour.has(n)) loose += k;
      }
      // mostly surrounded, or half surrounded with the rest still uncoloured parts
      if (edge && (inside / edge > 0.85 || (inside / edge > 0.45 && (inside + loose) / edge > 0.97))) { colour.set(l, name); made.add(l); }
    }
  }
  // regions given no colour take the colour of the neighbour they share most edge with
  const all = [...seg.pole.keys()];
  for (let pass = 0; pass < 50; pass++) {
    let changed = false;
    for (const l of all) {
      if (colour.has(l)) continue;
      let best = null, most = 0;
      for (const [n, k] of seg.touch.get(l) || []) if (colour.has(n) && k > most) { most = k; best = n; }
      if (best !== null) { colour.set(l, colour.get(best)); changed = true; }
    }
    if (!changed) break;
  }
  const { w, h } = img;
  const over = new Map();
  for (const { name, region, poly, flower } of patches) {
    if (flower) {
      const [cx, cy, r] = flower, out = new Set(), todo = [];
      const within = (x, y) => x >= 0 && y >= 0 && x < w && y < h && (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
      for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) {
        if (within(x, y) && (x - cx) ** 2 + (y - cy) ** 2 > (r - 1.5) ** 2 && img.g[y * w + x] >= DARK) { out.add(y * w + x); todo.push([x, y]); }
      }
      while (todo.length) {
        const [x, y] = todo.pop();
        for (const [a, b] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) if (within(a, b) && !out.has(b * w + a) && img.g[b * w + a] >= DARK) { out.add(b * w + a); todo.push([a, b]); }
      }
      for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) {
        if (within(x, y) && !out.has(y * w + x)) over.set(y * w + x, (x - cx) ** 2 + (y - cy) ** 2 <= (r * 0.3) ** 2 ? 'yellow' : 'white');
      }
      continue;
    }
    const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
    for (let y = Math.max(0, Math.floor(Math.min(...ys))); y <= Math.min(h - 1, Math.max(...ys)); y++) {
      for (let x = Math.max(0, Math.floor(Math.min(...xs))); x <= Math.min(w - 1, Math.max(...xs)); x++) {
        if (region !== null && seg.full[y * w + x] !== region) continue;
        let inside = false;
        for (let a = 0, b = poly.length - 1; a < poly.length; b = a++) {
          const [xa, ya] = poly[a], [xb, yb] = poly[b];
          if (ya > y !== yb > y && x < ((xb - xa) * (y - ya)) / (yb - ya) + xa) inside = !inside;
        }
        if (inside) over.set(y * w + x, name);
      }
    }
  }
  // the paint buckets: light pixels joined to the point, then a pixel more so
  // the soft edge of the line takes the colour too
  const FILL_MAX = 2000;
  for (const { name, at: [ax, ay] } of fills) {
    // a point a pixel or two onto a line moves to the nearest light pixel
    let x0 = ax, y0 = ay;
    if (img.g[ay * w + ax] < DARK) {
      let bestD = 99;
      for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
        const X = ax + dx, Y = ay + dy, d = dx * dx + dy * dy;
        if (X >= 0 && Y >= 0 && X < w && Y < h && img.g[Y * w + X] >= DARK && d < bestD) { bestD = d; x0 = X; y0 = Y; }
      }
    }
    const seen = new Set([y0 * w + x0]), todo = [y0 * w + x0];
    if (img.g[todo[0]] < DARK - 25) { console.warn(`${slug}: fill ${name} at ${x0},${y0} starts on a line`); continue; }
    while (todo.length && seen.size <= FILL_MAX) {
      const p = todo.pop(), x = p % w;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) {
        if (q < 0 || q >= w * h || seen.has(q) || img.g[q] < DARK - 25) continue;
        seen.add(q); todo.push(q);
      }
    }
    if (seen.size > FILL_MAX) { console.warn(`${slug}: fill ${name} at ${x0},${y0} leaks out, skipped`); continue; }
    for (const p of seen) {
      over.set(p, name);
      const x = p % w;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) if (q >= 0 && q < w * h && !seen.has(q)) over.set(q, name);
    }
  }
  return { colour, over, fallback, chosen };
}

function build(slug) {
  const { img, seg } = load(slug);
  const { colour, over, fallback } = resolve(slug, img, seg);
  const { w, h, g } = img;
  const out = Buffer.alloc(w * h * 3);
  const cache = new Map();
  for (let i = 0; i < w * h; i++) {
    const name = over.get(i) || colour.get(seg.full[i]) || fallback;
    let rgb = cache.get(name); if (!rgb) cache.set(name, (rgb = hex(name)));
    const k = g[i] / 255;
    out[i * 3] = rgb[0] * k; out[i * 3 + 1] = rgb[1] * k; out[i * 3 + 2] = rgb[2] * k;
  }
  const webp = ['-c:v', 'libwebp', '-quality', '82', '-compression_level', '6'];
  encode(out, w, h, 'rgb24', path.join(ROOT, 'pages', `${slug}.webp`), webp);
  encode(g, w, h, 'gray', path.join(ROOT, 'pages', 'line', `${slug}.webp`), ['-pix_fmt', 'yuv420p', ...webp]);
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', path.join(ROOT, 'pages', `${slug}.webp`), '-vf', 'scale=480:-2:flags=lanczos', ...webp, path.join(ROOT, 'pages', 'thumbs', `${slug}.webp`)]);
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', path.join(ROOT, 'pages', 'line', `${slug}.webp`), '-vf', 'scale=480:-2:flags=lanczos', ...webp, path.join(ROOT, 'pages', 'thumbs', `${slug}-line.webp`)]);
  const missing = [...seg.pole.keys()].filter((l) => !colour.has(l)).length;
  console.log(`${slug}: built ${w}x${h}${missing ? `, ${missing} regions fell back to ${fallback}` : ''}`);
}

// A close-up of the page as built, enlarged, with every area numbered:
// node tools/seg.js zoom <slug> x y w h [scale]  -> build/zoom-<slug>.png
function zoom(slug, x0, y0, cw, ch, scale = 3) {
  const { img, seg: s } = load(slug);
  const { colour, over, fallback } = resolve(slug, img, s);
  const { w, g } = img;
  const W = cw * scale, H = ch * scale;
  const out = Buffer.alloc(W * H * 3);
  const cache = new Map();
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const sx = x0 + Math.floor(x / scale), sy = y0 + Math.floor(y / scale);
    const i = sy * w + sx;
    const name = over.get(i) || colour.get(s.full[i]) || fallback;
    let rgb = cache.get(name); if (!rgb) cache.set(name, (rgb = hex(name)));
    const k = g[i] / 255, o = (y * W + x) * 3;
    out[o] = rgb[0] * k; out[o + 1] = rgb[1] * k; out[o + 2] = rgb[2] * k;
  }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if ((x % (10 * scale) === 0 && (x0 + x / scale) % 10 === 0) || (y % (10 * scale) === 0 && (y0 + y / scale) % 10 === 0)) {
      const o = (y * W + x) * 3; out[o] = (out[o] + 0) >> 1; out[o + 1] = (out[o + 1] + 180) >> 1; out[o + 2] = (out[o + 2] + 255) >> 1;
    }
  }
  const put = (x, y, rgb) => { if (x >= 0 && y >= 0 && x < W && y < H) { const o = (y * W + x) * 3; out[o] = rgb[0]; out[o + 1] = rgb[1]; out[o + 2] = rgb[2]; } };
  const S = 2;
  // each area's number at the point deepest inside it, within the close-up
  const best = new Map();
  for (let y = y0; y < y0 + ch; y++) for (let x = x0; x < x0 + cw; x++) {
    const l = s.label[y * w + x]; if (!l) continue;
    // distance to the area's edge, cheaply: how far the same area runs each way
    let d = 0;
    while (d < 40 && s.label[y * w + x + d + 1] === l && s.label[y * w + x - d - 1] === l && s.label[(y + d + 1) * w + x] === l && s.label[(y - d - 1) * w + x] === l) d++;
    const b = best.get(l);
    if (!b || d > b.d) best.set(l, { d, x, y });
  }
  for (const [l, p] of best) {
    if (p.d < 1) continue;
    const str = String(l), tw = str.length * 4 * S - S, th = 5 * S;
    const cx = (p.x - x0) * scale + scale / 2, cy = (p.y - y0) * scale + scale / 2;
    const bx = Math.round(cx - tw / 2), by = Math.round(cy - th / 2);
    for (let y = -1; y < th + 1; y++) for (let x = -1; x < tw + 1; x++) put(bx + x, by + y, [255, 255, 255]);
    [...str].forEach((c, k) => FONT[c].forEach((row, ry) => [...row].forEach((bit, rx) => {
      if (bit === '1') for (let a = 0; a < S; a++) for (let b = 0; b < S; b++) put(bx + k * 4 * S + rx * S + b, by + ry * S + a, [210, 0, 0]);
    })));
  }
  // the page coordinates of every other grid line, along the top and the left
  const tag = (str, bx, by) => [...str].forEach((c, k) => FONT[c].forEach((row, ry) => [...row].forEach((bit, rx) => {
    for (let a = 0; a < S; a++) for (let b = 0; b < S; b++) put(bx + k * 4 * S + rx * S + b, by + ry * S + a, bit === '1' ? [0, 60, 200] : [255, 255, 255]);
  })));
  for (let v = Math.ceil(x0 / 20) * 20; v < x0 + cw; v += 20) tag(String(v), (v - x0) * scale + 2, 2);
  for (let v = Math.ceil(y0 / 20) * 20; v < y0 + ch; v += 20) tag(String(v), 2, (v - y0) * scale + 2);
  encode(out, W, H, 'rgb24', path.join(ROOT, 'build', `zoom-${slug}.png`));
}

module.exports = { load, resolve, build, hex, sources, PALETTE };
const [cmd, arg, min] = require.main === module ? process.argv.slice(2) : [];
if (!cmd);
else if (cmd === 'overlay') overlay(arg, +(min || 600));
else if (cmd === 'at') {
  // node tools/seg.js at <slug> x,y x,y ...  (pixels of the overlay)
  const img = crop(decode(path.join(SRC, sources[arg])), arg);
  const seg = segment(img);
  for (const xy of process.argv.slice(4)) { const [x, y] = xy.split(',').map(Number); console.log(xy, '->', seg.full[y * img.w + x]); }
}
else if (cmd === 'zoom') zoom(arg, ...process.argv.slice(4).map(Number));
else if (cmd === 'build') (arg === 'all' ? Object.keys(sources).filter((s) => fs.existsSync(path.join(__dirname, 'spec', `${s}.txt`))) : [arg]).forEach(build);
else if (require.main === module) console.log('usage: node tools/seg.js overlay <slug> [minArea] | build <slug>|all');
