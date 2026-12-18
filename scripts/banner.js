#!/usr/bin/env node
// Renders the README's banner: opens docs/images/banner.html in Chromium (playwright-core, a dev dependency), draws it
// frame by frame through its render(t), and writes docs/images/banner.png, an animated PNG (APNG) that loops.
//
//   node scripts/banner.js                 needs a Chromium playwright-core can launch (`npx playwright-core install
//                                          chromium-headless-shell`), or CHROMIUM=/path/to/chrome
//   FPS=15 SCALE=1.5 node scripts/banner.js     the defaults
//
// The loop starts on the finished banner, near the end of its hold, so that is what shows first, and what a viewer
// that does not animate shows (the default image is the first frame). After it, a frame stores only the areas that
// changed, with the pixels that did not transparent, so the file stays small. Node built-ins only, besides
// playwright-core.

const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const { chromium } = require("playwright-core");

const ROOT = path.join(__dirname, "..");
const PAGE = path.join(ROOT, "docs", "images", "banner.html");
const OUT = path.join(ROOT, "docs", "images", "banner.png");
const FPS = Number(process.env.FPS || 15);
const SCALE = Number(process.env.SCALE || 1.5);

// ── PNG in ──

/** The pixels of an 8-bit, non-interlaced RGB or RGBA PNG (what Chromium's screenshots are), as RGB. */
function decode(buffer) {
  let pos = 8, width = 0, height = 0, type = 0;
  const idat = [];
  while (pos < buffer.length) {
    const length = buffer.readUInt32BE(pos);
    const name = buffer.toString("latin1", pos + 4, pos + 8);
    const data = buffer.subarray(pos + 8, pos + 8 + length);
    if (name === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      type = data[9];
      if (data[8] !== 8 || (type !== 2 && type !== 6) || data[12] !== 0) throw new Error("unexpected PNG format");
    } else if (name === "IDAT") idat.push(data);
    pos += 12 + length;
  }
  const bpp = type === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * bpp;
  const pixels = Buffer.alloc(width * height * 3);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? line[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
      line[i] = (line[i] + [0, a, b, (a + b) >> 1, paeth(a, b, c)][filter]) & 255;
    }
    for (let x = 0; x < width; x++) line.copy(pixels, (y * width + x) * 3, x * bpp, x * bpp + 3);
    prev = line;
  }
  return { width, height, pixels };
}

function paeth(a, b, c) {
  const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

// ── PNG out ──

/**
 * The zlib stream of a rectangle as RGBA, each row with the filter that leaves the smallest sum. With `under` (the frame
 * shown before), a pixel that has not changed is written fully transparent, so the frame is drawn over the one before
 * and costs little more than the pixels that moved.
 */
function compress(image, { x, y, w, h }, under = null) {
  const stride = w * 4;
  const out = Buffer.alloc(h * (stride + 1));
  let prev = Buffer.alloc(stride);
  for (let row = 0; row < h; row++) {
    const line = Buffer.alloc(stride);
    for (let col = 0; col < w; col++) {
      const i = ((y + row) * image.width + x + col) * 3;
      const same = under && image.pixels[i] === under.pixels[i] && image.pixels[i + 1] === under.pixels[i + 1] && image.pixels[i + 2] === under.pixels[i + 2];
      if (!same) {
        image.pixels.copy(line, col * 4, i, i + 3);
        line[col * 4 + 3] = 255;
      }
    }
    let best = null, bestSum = Infinity;
    for (let f = 0; f < 5; f++) {
      const filtered = Buffer.alloc(stride);
      let sum = 0;
      for (let i = 0; i < stride; i++) {
        const a = i >= 4 ? line[i - 4] : 0, b = prev[i], c = i >= 4 ? prev[i - 4] : 0;
        const v = (line[i] - [0, a, b, (a + b) >> 1, paeth(a, b, c)][f]) & 255;
        filtered[i] = v;
        sum += v < 128 ? v : 256 - v;
      }
      if (sum < bestSum) [best, bestSum] = [{ f, filtered }, sum];
    }
    out[row * (stride + 1)] = best.f;
    best.filtered.copy(out, row * (stride + 1) + 1);
    prev = line;
  }
  return zlib.deflateSync(out, { level: 9, memLevel: 9 });
}

function chunk(name, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(name, 4, "latin1");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

/** Where two frames differ: a rectangle around each group of changed pixels, groups split by GAP unchanged pixels. */
const GAP = 48;
function changed(a, b) {
  const { width, height } = a;
  const diff = new Uint8Array(width * height);
  for (let p = 0; p < width * height; p++) {
    const i = p * 3;
    diff[p] = a.pixels[i] !== b.pixels[i] || a.pixels[i + 1] !== b.pixels[i + 1] || a.pixels[i + 2] !== b.pixels[i + 2] ? 1 : 0;
  }
  const any = (x0, x1, y0, y1, byColumn) => {
    const hits = [];
    for (let k = byColumn ? x0 : y0; k <= (byColumn ? x1 : y1); k++) {
      let hit = false;
      for (let j = byColumn ? y0 : x0; j <= (byColumn ? y1 : x1) && !hit; j++) hit = diff[byColumn ? j * width + k : k * width + j] === 1;
      hits.push(hit);
    }
    return hits;
  };
  /** The runs of `hits` that are true, joined across gaps shorter than GAP, as [first, last] offsets. */
  const runs = (hits) => {
    const out = [];
    hits.forEach((hit, k) => {
      if (!hit) return;
      const last = out.at(-1);
      if (last && k - last[1] <= GAP) last[1] = k;
      else out.push([k, k]);
    });
    return out;
  };
  const rects = [];
  for (const [cx0, cx1] of runs(any(0, width - 1, 0, height - 1, true))) {
    for (const [ry0, ry1] of runs(any(cx0, cx1, 0, height - 1, false))) {
      const columns = runs(any(cx0, cx1, ry0, ry1, true));
      const x0 = cx0 + columns[0][0], x1 = cx0 + columns.at(-1)[1];
      rects.push({ x: x0, y: ry0, w: x1 - x0 + 1, h: ry1 - ry0 + 1 });
    }
  }
  return rects;
}

/** How long each but the last of the frames that draw one step's separate areas is shown: short, but over 10 ms. */
const SPLIT_MS = 15;

/**
 * An APNG that loops forever through `frames` ({image, delayMs}); the first is also the default image. A frame the same
 * as the one before lengthens it; one that changes several areas apart becomes a frame for each, shown in turn.
 */
function apng(frames) {
  const { width, height } = frames[0].image;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;

  // The loop's first frame follows its last: it is whole (blend source), so whatever came before does not matter.
  const stored = [{ image: frames[0].image, under: null, rect: { x: 0, y: 0, w: width, h: height }, delayMs: frames[0].delayMs }];
  for (let i = 1; i < frames.length; i++) {
    const rects = changed(frames[i - 1].image, frames[i].image);
    if (!rects.length) {
      stored.at(-1).delayMs += frames[i].delayMs;
      continue;
    }
    rects.forEach((rect, k) => {
      const last = k === rects.length - 1;
      const delayMs = last ? Math.max(SPLIT_MS, frames[i].delayMs - SPLIT_MS * (rects.length - 1)) : SPLIT_MS;
      stored.push({ image: frames[i].image, under: frames[i - 1].image, rect, delayMs });
    });
  }

  const actl = Buffer.alloc(8);
  actl.writeUInt32BE(stored.length, 0);
  actl.writeUInt32BE(0, 4);
  const parts = [Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("acTL", actl)];
  let seq = 0;
  for (const { image, under, rect, delayMs } of stored) {
    const fctl = Buffer.alloc(26);
    fctl.writeUInt32BE(seq++, 0);
    fctl.writeUInt32BE(rect.w, 4);
    fctl.writeUInt32BE(rect.h, 8);
    fctl.writeUInt32BE(rect.x, 12);
    fctl.writeUInt32BE(rect.y, 16);
    fctl.writeUInt16BE(Math.round(delayMs), 20);
    fctl.writeUInt16BE(1000, 22);
    fctl[24] = 0; // dispose: none, the next frame draws over this one
    fctl[25] = under ? 1 : 0; // blend: over the frame before (its unchanged pixels are transparent), or whole
    parts.push(chunk("fcTL", fctl));
    if (!under) {
      parts.push(chunk("IDAT", compress(image, rect)));
      continue;
    }
    const seqBuf = Buffer.alloc(4);
    seqBuf.writeUInt32BE(seq++, 0);
    parts.push(chunk("fdAT", Buffer.concat([seqBuf, compress(image, rect, under)])));
  }
  parts.push(chunk("IEND", Buffer.alloc(0)));
  return { buffer: Buffer.concat(parts), frames: stored.length };
}

async function main() {
  const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 400 }, deviceScaleFactor: SCALE });
    await page.goto(`file://${PAGE}?still`);
    await page.evaluate(() => document.fonts.ready);
    const { DURATION, TIMING } = await page.evaluate(() => window.BANNER);
    const banner = page.locator("#banner");
    const shot = async (t) => {
      await page.evaluate((t) => window.render(t), t);
      return decode(await banner.screenshot({ type: "png" }));
    };

    // From 1.5 s before the end of the hold, once round: the rest of the hold comes back at the end and joins it.
    const start = TIMING.rest + TIMING.fill + TIMING.hold - 1.5;
    const frames = [];
    const count = Math.round(DURATION * FPS);
    for (let i = 0; i < count; i++) frames.push({ image: await shot(start + i / FPS), delayMs: 1000 / FPS });

    const { buffer, frames: stored } = apng(frames);
    fs.writeFileSync(OUT, buffer);
    const { width, height } = frames[0].image;
    console.log(`${path.relative(ROOT, OUT)}: ${width}x${height}, ${stored} frames, ${(buffer.length / 1024).toFixed(0)} KiB`);
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
