// Makes the Hello Kitty pages from the pictures in ../hello kitty/, which come with
// their own coloring page already traced (see ../hello kitty/lineart.js), so they
// skip seg.js. For each page in tools/kitty.json it writes the colour picture the
// brush reveals, the line art under it, and a thumbnail of each.
//   node tools/kitty.js [slug]      then  node tools/release.js
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, '..', 'hello kitty');
const BOX = 1200; // longest side; the other pages are 1136 high
const pages = JSON.parse(fs.readFileSync(path.join(__dirname, 'kitty.json'), 'utf8'));
delete pages._;

const webp = ['-c:v', 'libwebp', '-quality', '82', '-compression_level', '6'];
const ff = (args) => execFileSync('ffmpeg', ['-y', '-v', 'error', ...args]);

function make(slug) {
  const { src, crop } = pages[slug];
  const color = path.join(SRC, 'converted', `${src}.jpg`);
  const line = path.join(SRC, 'converted-line-art', `${src}.png`);
  const fit = `${crop ? `crop=${crop[2]}:${crop[3]}:${crop[0]}:${crop[1]},` : ''}scale=w=${BOX}:h=${BOX}:force_original_aspect_ratio=decrease:flags=lanczos,scale=trunc(iw/2)*2:trunc(ih/2)*2`;
  ff(['-i', color, '-vf', fit, ...webp, path.join(ROOT, 'pages', `${slug}.webp`)]);
  ff(['-i', line, '-vf', `${fit},format=gray`, '-pix_fmt', 'yuv420p', ...webp, path.join(ROOT, 'pages', 'line', `${slug}.webp`)]);
  ff(['-i', path.join(ROOT, 'pages', `${slug}.webp`), '-vf', 'scale=480:-2:flags=lanczos', ...webp, path.join(ROOT, 'pages', 'thumbs', `${slug}.webp`)]);
  ff(['-i', path.join(ROOT, 'pages', 'line', `${slug}.webp`), '-vf', 'scale=480:-2:flags=lanczos', ...webp, path.join(ROOT, 'pages', 'thumbs', `${slug}-line.webp`)]);
  console.log(slug);
}

const only = process.argv[2];
for (const slug of only ? [only] : Object.keys(pages)) make(slug);
