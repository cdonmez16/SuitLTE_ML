/* geotiff-lite – dependency-free GeoTIFF reader/writer for the GeoAI-LTE Explorer.
   Reads: classic TIFF and BigTIFF, strips or tiles, uncompressed / Deflate (8, 32946) / LZW (5) / PackBits (32773),
          predictor 1, 2 (horizontal) and 3 (floating point), uint8/16/32, int8/16/32, float32/64, first band
          (chunky or planar), GeoKeys (EPSG), ModelPixelScale/Tiepoint or ModelTransformation, GDAL_NODATA.
   Not supported: JPEG/WebP/ZSTD/LERC compression, rotated grids – convert with
          gdal_translate -co COMPRESS=DEFLATE in.tif out.tif
   Writes: float32, uncompressed, single band, north-up, EPSG GeoKeys + GDAL_NODATA (opens in QGIS/ArcGIS/GDAL).  */
(function (root) {
  "use strict";
  const TYPES = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 16: 8, 17: 8, 18: 8 };

  async function inflate(u8) {
    if (typeof DecompressionStream === "undefined") throw new Error("this browser cannot decompress Deflate (no DecompressionStream)");
    const ds = new DecompressionStream("deflate");
    const stream = new Blob([u8]).stream().pipeThrough(ds);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  function lzw(input, expected) {
    const out = new Uint8Array(expected || input.length * 4);
    let op = 0, bitPos = 0, codeLen = 9, dict = [], prev = null;
    const reset = () => { dict = []; for (let i = 0; i < 256; i++) dict[i] = [i]; dict[256] = null; dict[257] = null; codeLen = 9; prev = null; };
    const read = () => { let v = 0; for (let i = 0; i < codeLen; i++) { const B = input[(bitPos + i) >> 3]; v = (v << 1) | ((B >> (7 - ((bitPos + i) & 7))) & 1); } bitPos += codeLen; return v; };
    reset();
    while (bitPos + codeLen <= input.length * 8) {
      const code = read();
      if (code === 257) break;
      if (code === 256) { reset(); continue; }
      let entry;
      if (code < dict.length && dict[code]) entry = dict[code];
      else if (prev) entry = prev.concat([prev[0]]);
      else throw new Error("corrupt LZW stream");
      for (const b of entry) { if (op < out.length) out[op++] = b; }
      if (prev) dict.push(prev.concat([entry[0]]));
      prev = entry;
      if (dict.length + 1 >= (1 << codeLen) && codeLen < 12) codeLen++;
    }
    return out.subarray(0, op);
  }
  function packbits(u8, expected) {
    const out = new Uint8Array(expected); let i = 0, o = 0;
    while (i < u8.length && o < expected) { const n = (u8[i] << 24) >> 24; i++;
      if (n >= 0) { for (let k = 0; k <= n; k++) out[o++] = u8[i++]; } else if (n !== -128) { const b = u8[i++]; for (let k = 0; k < 1 - n; k++) out[o++] = b; } }
    return out;
  }

  function parseIFD(dv, little, big) {
    const u16 = (o) => dv.getUint16(o, little), u32 = (o) => dv.getUint32(o, little);
    const u64 = (o) => { const lo = dv.getUint32(o + (little ? 0 : 4), little), hi = dv.getUint32(o + (little ? 4 : 0), little); return hi * 4294967296 + lo; };
    const off = big ? u64(8) : u32(4);
    const n = big ? u64(off) : u16(off), tags = {};
    for (let i = 0; i < n; i++) {
      const e = big ? off + 8 + i * 20 : off + 2 + i * 12;
      const tag = u16(e), type = u16(e + 2), count = big ? u64(e + 4) : u32(e + 4);
      const size = (TYPES[type] || 1) * count, inline = big ? 8 : 4;
      const vo = size <= inline ? e + (big ? 12 : 8) : (big ? u64(e + 12) : u32(e + 8));
      const vals = [];
      if (type === 2) { let s = ""; for (let k = 0; k < count; k++) { const c = dv.getUint8(vo + k); if (c) s += String.fromCharCode(c); } tags[tag] = s; continue; }
      for (let k = 0; k < count; k++) {
        const p = vo + k * (TYPES[type] || 1);
        vals.push(type === 3 ? u16(p) : type === 4 || type === 13 ? u32(p) : type === 16 || type === 18 ? u64(p) : type === 12 ? dv.getFloat64(p, little) :
          type === 11 ? dv.getFloat32(p, little) : type === 8 ? dv.getInt16(p, little) : type === 9 ? dv.getInt32(p, little) : type === 6 ? dv.getInt8(p) :
          type === 5 ? u32(p) / u32(p + 4) : dv.getUint8(p));
      }
      tags[tag] = vals;
    }
    return tags;
  }

  function sampleReader(fmt, bits, little) {
    const k = fmt + ":" + bits;
    const m = { "1:8": [1, (d, o) => d.getUint8(o)], "2:8": [1, (d, o) => d.getInt8(o)], "1:16": [2, (d, o) => d.getUint16(o, little)], "2:16": [2, (d, o) => d.getInt16(o, little)],
      "1:32": [4, (d, o) => d.getUint32(o, little)], "2:32": [4, (d, o) => d.getInt32(o, little)], "3:32": [4, (d, o) => d.getFloat32(o, little)], "3:64": [8, (d, o) => d.getFloat64(o, little)] }[k];
    if (!m) throw new Error(`unsupported sample format ${fmt}/${bits}-bit`);
    return m;
  }

  function undoPredictor(buf, pred, w, h, spp, bps, fmt, little) {
    if (pred === 2) {
      const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
      for (let r = 0; r < h; r++) for (let c = spp; c < w * spp; c++) {
        const i = (r * w * spp + c) * bps, j = i - spp * bps;
        if (bps === 1) buf[i] = (buf[i] + buf[j]) & 255;
        else if (bps === 2) dv.setUint16(i, (dv.getUint16(i, little) + dv.getUint16(j, little)) & 65535, little);
        else if (bps === 4) dv.setUint32(i, (dv.getUint32(i, little) + dv.getUint32(j, little)) >>> 0, little);
      }
      return buf;
    }
    if (pred === 3) {     // floating-point predictor: byte-wise differencing of byte-planes, big-endian order
      const rowBytes = w * spp * bps, out = new Uint8Array(buf.length);
      for (let r = 0; r < h; r++) {
        const row = buf.subarray(r * rowBytes, (r + 1) * rowBytes);
        for (let i = 1; i < rowBytes; i++) row[i] = (row[i] + row[i - 1]) & 255;
        const n = w * spp;
        for (let s = 0; s < n; s++) for (let b = 0; b < bps; b++) {
          const v = row[b * n + s];
          out[r * rowBytes + s * bps + (little ? bps - 1 - b : b)] = v;
        }
      }
      return out;
    }
    return buf;
  }

  async function read(arrayBuffer) {
    const dv = new DataView(arrayBuffer), bo = dv.getUint16(0);
    if (bo !== 0x4949 && bo !== 0x4d4d) throw new Error("not a TIFF file");
    const little = bo === 0x4949, magic = dv.getUint16(2, little), big = magic === 43;
    if (magic !== 42 && !big) throw new Error("not a TIFF file");
    const T = parseIFD(dv, little, big);
    const W = T[256][0], H = T[257][0], bits = (T[258] || [1])[0], comp = (T[259] || [1])[0], spp = (T[277] || [1])[0];
    const fmt = (T[339] || [1])[0], pred = (T[317] || [1])[0], planar = (T[284] || [1])[0];
    if (![1, 5, 8, 32946, 32773].includes(comp)) throw new Error(`compression ${comp} not supported – convert with: gdal_translate -co COMPRESS=DEFLATE in.tif out.tif`);
    const [bps, get] = sampleReader(fmt, bits, little);
    const tiled = !!T[322];
    const tw = tiled ? T[322][0] : W, th = tiled ? T[323][0] : (T[278] || [H])[0];
    const offs = tiled ? T[324] : T[273], cnts = tiled ? T[325] : T[279];
    const out = new Float32Array(W * H);
    const across = Math.ceil(W / tw), down = Math.ceil(H / th), per = across * down;
    const cs = planar === 2 ? 1 : spp;
    for (let k = 0; k < per; k++) {    // first band only
      let raw = new Uint8Array(arrayBuffer, offs[k], cnts[k]);
      const expect = tw * th * cs * bps;
      if (comp === 8 || comp === 32946) raw = await inflate(raw);
      else if (comp === 5) raw = lzw(raw, expect);
      else if (comp === 32773) raw = packbits(raw, expect);
      else raw = new Uint8Array(raw);
      const rowsHere = tiled ? th : Math.min(th, H - Math.floor(k / across) * th);
      const blk = undoPredictor(new Uint8Array(raw), pred, tw, rowsHere, cs, bps, fmt, little);
      const bdv = new DataView(blk.buffer, blk.byteOffset, blk.byteLength);
      const r0 = Math.floor(k / across) * th, c0 = (k % across) * tw;
      for (let r = 0; r < rowsHere && r0 + r < H; r++) for (let c = 0; c < tw && c0 + c < W; c++) {
        const o = ((r * tw + c) * cs) * bps;
        if (o + bps <= blk.length) out[(r0 + r) * W + c0 + c] = get(bdv, o);
      }
    }
    // georeferencing
    let x0 = 0, y0 = 0, rx = 1, ry = 1, epsg = 0;
    if (T[33550] && T[33922]) { rx = T[33550][0]; ry = T[33550][1]; x0 = T[33922][3] - T[33922][0] * rx; y0 = T[33922][4] + T[33922][1] * ry; }
    else if (T[34264]) { const m = T[34264]; if (Math.abs(m[1]) > 1e-12 || Math.abs(m[4]) > 1e-12) throw new Error("rotated grids are not supported"); rx = m[0]; ry = -m[5]; x0 = m[3]; y0 = m[7]; }
    let pixelIsPoint = false;
    if (T[34735]) { const g = T[34735]; for (let i = 4; i < g.length; i += 4) { if (g[i] === 3072 || (g[i] === 2048 && !epsg)) epsg = g[i + 3]; if (g[i] === 1025 && g[i + 3] === 2) pixelIsPoint = true; } }
    if (pixelIsPoint) { x0 -= rx / 2; y0 += ry / 2; }
    let nodata = null;
    if (T[42113]) { const v = parseFloat(String(T[42113]).trim()); if (!Number.isNaN(v)) nodata = v; }
    for (let i = 0; i < out.length; i++) if ((nodata !== null && out[i] === Math.fround(nodata)) || !Number.isFinite(out[i])) out[i] = NaN;
    return { width: W, height: H, data: out, nodata, x0, y0, resX: rx, resY: ry, epsg, square: Math.abs(rx - ry) <= 1e-6 * Math.abs(rx) };
  }

  function write(data, grid, nodata = -9999) {
    const W = grid.ncols, H = grid.nrows, nImg = W * H * 4;
    const geokeys = [1, 1, 0, 3, 1024, 0, 1, grid.epsg >= 4000 && grid.epsg < 5000 ? 2 : 1, 1025, 0, 1, 1, grid.epsg >= 4000 && grid.epsg < 5000 ? 2048 : 3072, 0, 1, grid.epsg];
    const nd = String(nodata) + "\0";
    const entries = [[256, 4, 1, [W]], [257, 4, 1, [H]], [258, 3, 1, [32]], [259, 3, 1, [1]], [262, 3, 1, [1]], [273, 4, 1, [0]], [277, 3, 1, [1]],
      [278, 4, 1, [H]], [279, 4, 1, [nImg]], [284, 3, 1, [1]], [339, 3, 1, [3]], [33550, 12, 3, [grid.res, grid.res, 0]],
      [33922, 12, 6, [0, 0, 0, grid.x0, grid.y0, 0]], [34735, 3, geokeys.length, geokeys], [42113, 2, nd.length, nd]];
    const ifdSize = 2 + entries.length * 12 + 4;
    let extra = 0; const extraOff = [];
    entries.forEach((e) => { const sz = (TYPES[e[1]]) * e[2]; extraOff.push(sz > 4 ? extra : -1); if (sz > 4) extra += sz + (sz % 2); });
    const imgOff = 8 + ifdSize + extra;
    const buf = new ArrayBuffer(imgOff + nImg), dv = new DataView(buf);
    dv.setUint16(0, 0x4949); dv.setUint16(2, 42, true); dv.setUint32(4, 8, true); dv.setUint16(8, entries.length, true);
    entries.forEach((e, i) => {
      const p = 10 + i * 12; dv.setUint16(p, e[0], true); dv.setUint16(p + 2, e[1], true); dv.setUint32(p + 4, e[2], true);
      if (e[0] === 273) e[3] = [imgOff];
      const sz = TYPES[e[1]] * e[2], target = sz > 4 ? 8 + ifdSize + extraOff[i] : p + 8;
      if (sz > 4) dv.setUint32(p + 8, target, true);
      for (let k = 0; k < e[2]; k++) {
        const v = e[3][k], q = target + k * TYPES[e[1]];
        if (e[1] === 2) dv.setUint8(q, v.charCodeAt(0)); else if (e[1] === 3) dv.setUint16(q, v, true);
        else if (e[1] === 4) dv.setUint32(q, v, true); else if (e[1] === 12) dv.setFloat64(q, v, true);
      }
    });
    dv.setUint32(10 + entries.length * 12, 0, true);
    const img = new Float32Array(buf, imgOff, W * H);
    for (let i = 0; i < W * H; i++) img[i] = data[i] === data[i] ? data[i] : nodata;
    return new Uint8Array(buf);
  }

  /* Put a raster onto a target grid (same CRS). Finer source: mean of source pixels per target cell
     (mode for categorical); coarser or equal source: nearest neighbour. Returns Float32Array. */
  function toGrid(src, grid, categorical) {
    const out = new Float32Array(grid.nrows * grid.ncols).fill(NaN);
    const finer = src.resX < grid.res * 0.75;
    if (finer) {
      const sum = new Float64Array(out.length), cnt = new Float64Array(out.length), modes = categorical ? new Map() : null;
      for (let r = 0; r < src.height; r++) {
        const y = src.y0 - (r + 0.5) * src.resY, gr = Math.floor((grid.y0 - y) / grid.res);
        if (gr < 0 || gr >= grid.nrows) continue;
        for (let c = 0; c < src.width; c++) {
          const v = src.data[r * src.width + c]; if (!(v === v)) continue;
          const x = src.x0 + (c + 0.5) * src.resX, gc = Math.floor((x - grid.x0) / grid.res);
          if (gc < 0 || gc >= grid.ncols) continue;
          const i = gr * grid.ncols + gc;
          if (categorical) { let m = modes.get(i); if (!m) modes.set(i, (m = new Map())); m.set(v, (m.get(v) || 0) + 1); }
          else { sum[i] += v; cnt[i]++; }
        }
      }
      if (categorical) modes.forEach((m, i) => { let best = NaN, n = -1; m.forEach((k, v) => { if (k > n) { n = k; best = v; } }); out[i] = best; });
      else for (let i = 0; i < out.length; i++) if (cnt[i]) out[i] = sum[i] / cnt[i];
    } else {
      for (let r = 0; r < grid.nrows; r++) {
        const y = grid.y0 - (r + 0.5) * grid.res, sr = Math.floor((src.y0 - y) / src.resY);
        if (sr < 0 || sr >= src.height) continue;
        for (let c = 0; c < grid.ncols; c++) {
          const x = grid.x0 + (c + 0.5) * grid.res, sc = Math.floor((x - src.x0) / src.resX);
          if (sc >= 0 && sc < src.width) out[r * grid.ncols + c] = src.data[sr * src.width + sc];
        }
      }
    }
    return out;
  }

  /* Grid for a new project from the first raster, coarsened by an integer factor to stay under maxCells. */
  function gridFrom(src, maxCells = 1200000) {
    const f = Math.max(1, Math.ceil(Math.sqrt((src.width * src.height) / maxCells)));
    return { nrows: Math.ceil(src.height / f), ncols: Math.ceil(src.width / f), res: src.resX * f, x0: src.x0, y0: src.y0, epsg: src.epsg || 0 };
  }

  const api = { read, write, toGrid, gridFrom, lzw, packbits };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.GeoTIFFLite = api;
})(typeof window !== "undefined" ? window : globalThis);
