/**
 * 生成阶段下载「本次轨迹范围」的街道底图瓦片，输出 <home>/data/tiles.json。
 * 报告页面把它 Base64 内嵌，因此双击离线打开、任意静态服务、任意预览面板
 * 都能看到真实街道底图 + 轨迹，不依赖任何运行时代理、不需要地图 Key、不需要联网。
 *
 * 用法: node fetch-tiles.cjs --home <dir> [--source amap|osm] [--no-tiles]
 * 退出码: 0 成功（含无轨迹/无网络时的安全降级）| 1 参数错误
 *
 * 底图来源说明：
 *   amap（默认，中国区推荐）：高德公开瓦片 CDN，中文道路标注，无需 Key；
 *   osm（国际/备选）：OpenStreetMap 官方瓦片，需遵守 OSM 瓦片使用政策。
 * 页面会显示来源署名。下载失败时自动不写 tiles.json，报告自动降级为内置 SVG 轨迹图。
 */
const fs = require("fs");
const path = require("path");

function arg(name, dflt) {
  const i = process.argv.indexOf("--" + name);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--")
    ? process.argv[i + 1] : dflt;
}
const HOME = path.resolve(arg("home", process.env.GARMIN_HOME || "./garmin-data"));
const DATA = path.join(HOME, "data");
const OUT = path.join(DATA, "tiles.json");
const SOURCE = arg("source", "amap").toLowerCase() === "osm" ? "osm" : "amap";
const TILE = 256;
const UA = "Mozilla/5.0 (compatible; GarminTrainingReport/1.0; personal use)";

const w = (p, v) => fs.writeFileSync(p, typeof v === "string" ? v : JSON.stringify(v));

// WGS-84 -> GCJ-02（高德/腾讯底图使用火星坐标，必须与瓦片对齐）
function outOfChina(la, lo) { return !(lo > 73.66 && lo < 135.05 && la > 3.86 && la < 53.55); }
function tLat(x, y) { var r = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x)); r += (20 * Math.sin(6 * x * Math.PI) + 20 * Math.sin(2 * x * Math.PI)) * 2 / 3; r += (20 * Math.sin(y * Math.PI) + 40 * Math.sin(y / 3 * Math.PI)) * 2 / 3; r += (160 * Math.sin(y / 12 * Math.PI) + 320 * Math.sin(y * Math.PI / 30)) * 2 / 3; return r; }
function tLon(x, y) { var r = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x)); r += (20 * Math.sin(6 * x * Math.PI) + 20 * Math.sin(2 * x * Math.PI)) * 2 / 3; r += (20 * Math.sin(x * Math.PI) + 40 * Math.sin(x / 3 * Math.PI)) * 2 / 3; r += (150 * Math.sin(x / 12 * Math.PI) + 300 * Math.sin(x / 30 * Math.PI)) * 2 / 3; return r; }
function wgs2gcj(la, lo) {
  if (outOfChina(la, lo)) return [la, lo];
  var a = 6378245.0, ee = 0.00669342162296594323, pi = Math.PI;
  var dLat = tLat(lo - 105, la - 35), dLon = tLon(lo - 105, la - 35);
  var radLat = la / 180 * pi, magic = Math.sin(radLat);
  magic = 1 - ee * magic * magic;
  var sq = Math.sqrt(magic);
  dLat = (dLat * 180) / ((a * (1 - ee)) / (magic * sq) * pi);
  dLon = (dLon * 180) / (a / sq * Math.cos(radLat) * pi);
  return [la + dLat, lo + dLon];
}
// Web Mercator 全局像素坐标
function mercator(la, lo, z) {
  const n = TILE * Math.pow(2, z);
  const laR = Math.max(-85.05112878, Math.min(85.05112878, la)) * Math.PI / 180;
  return [(lo + 180) / 360 * n, (1 - Math.asinh(Math.tan(laR)) / Math.PI) / 2 * n];
}
function tileUrl(x, y, z) {
  if (SOURCE === "osm") return `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;
  const s = (x + y) % 4 + 1;
  return `https://webrd0${s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x=${x}&y=${y}&z=${z}`;
}

async function get(url) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 9000);
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA, "Accept": "image/png,image/jpeg,image/*" }, signal: ctrl.signal });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length < 200) throw new Error("瓦片内容过小");
    // 只接受 PNG / JPEG
    const isPng = buf[0] === 0x89 && buf[1] === 0x50;
    const isJpg = buf[0] === 0xff && buf[1] === 0xd8;
    if (!isPng && !isJpg) throw new Error("非图片响应");
    return "data:image/" + (isJpg ? "jpeg" : "png") + ";base64," + buf.toString("base64");
  } finally { clearTimeout(t); }
}

(async () => {
  if (process.argv.includes("--no-tiles")) {
    try { fs.unlinkSync(OUT); } catch {}
    console.log("🗺️  已按 --no-tiles 跳过街道底图，报告将使用内置 SVG 轨迹图");
    return;
  }
  let poly = null;
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(DATA, "latest-raw.json"), "utf-8"));
    const body = raw.extra && raw.extra.details ? raw.extra.details.body : null;
    if (body) {
      const det = JSON.parse(body);
      const p = det.geoPolylineDTO && det.geoPolylineDTO.polyline;
      if (Array.isArray(p) && p.length > 1) poly = p;
    }
  } catch (e) { console.log("🗺️  无轨迹明细，跳过底图:", e.message); }
  if (!poly) {
    try { fs.unlinkSync(OUT); } catch {}
    console.log("🗺️  本次活动无 GPS 轨迹，跳过底图（报告显示内置 SVG）");
    return;
  }

  // 与报告页面同样的抽稀策略（~600 点）
  const target = 600, step = Math.max(1, Math.floor(poly.length / target));
  const pts = [];
  for (let i = 0; i < poly.length; i += step) pts.push([poly[i].lat, poly[i].lon]);
  const lp = poly[poly.length - 1];
  if (pts[pts.length - 1][0] !== lp.lat || pts[pts.length - 1][1] !== lp.lon) pts.push([lp.lat, lp.lon]);

  const gcj = pts.map(p => SOURCE === "osm" ? p : wgs2gcj(p[0], p[1]));

  // 选 zoom：让轨迹 bbox 高度落在 180~300 瓦片像素，优先接近 250
  let best = null;
  for (let z = 17; z >= 11; z--) {
    const xy = gcj.map(p => mercator(p[0], p[1], z));
    const xs = xy.map(p => p[0]), ys = xy.map(p => p[1]);
    const bw = Math.max(...xs) - Math.min(...xs), bh = Math.max(...ys) - Math.min(...ys);
    const score = Math.abs(bh - 250);
    if (!best || score < best.score) best = { z, xy, bw, bh, score,
      minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
  }
  const { z, xy, bw, bh } = best;
  const cx = (best.minX + best.maxX) / 2, cy = (best.minY + best.maxY) / 2;
  // 4×3 瓦片网格，以轨迹中心为中心；页面运行时按容器动态缩放/裁切
  const cols = 4, rows = 3;
  const x0 = Math.round(cx / TILE - cols / 2), y0 = Math.round(cy / TILE - rows / 2);
  const maxTile = Math.pow(2, z) - 1;
  const jobs = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    jobs.push({ i: r * cols + c, x: Math.max(0, Math.min(maxTile, x0 + c)), y: Math.max(0, Math.min(maxTile, y0 + r)) });
  }

  const tiles = new Array(jobs.length).fill(null);
  let cursor = 0, ok = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (cursor < jobs.length) {
      const j = jobs[cursor++];
      try { tiles[j.i] = await get(tileUrl(j.x, j.y, z)); ok++; }
      catch (e) { /* 单张失败留空 */ }
    }
  }));
  if (ok < 4) {
    try { fs.unlinkSync(OUT); } catch {}
    console.log(`🗺️  底图瓦片下载不足（${ok}/${jobs.length}），跳过内嵌，报告自动降级为内置 SVG 轨迹图`);
    return;
  }

  const gridW = cols * TILE, gridH = rows * TILE;
  const pathPx = xy.map(p => [ +(p[0] - x0 * TILE).toFixed(1), +(p[1] - y0 * TILE).toFixed(1) ]);
  w(OUT, {
    source: SOURCE, zoom: z, x0, y0, cols, rows, tile: TILE,
    lat: gcj.reduce((s, p) => s + p[0], 0) / gcj.length,
    gridW, gridH, tiles, path: pathPx,
    bbox: [ +(best.minX - x0 * TILE).toFixed(1), +(best.minY - y0 * TILE).toFixed(1),
            +(best.maxX - x0 * TILE).toFixed(1), +(best.maxY - y0 * TILE).toFixed(1) ],
    attribution: SOURCE === "osm" ? "© OpenStreetMap" : "© 高德地图",
    points: pts.length,
  });
  console.log(`🗺️  街道底图已就绪：${SOURCE} z${z} ${cols}×${rows} 瓦片（${ok}/${jobs.length} 张），轨迹 ${pts.length} 点，写入 data/tiles.json`);
})().catch(e => {
  console.log("🗺️  底图下载异常，报告自动降级为内置 SVG 轨迹图:", e.message);
  try { fs.unlinkSync(OUT); } catch {}
});
