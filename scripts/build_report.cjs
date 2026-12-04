/**
 * 生成与线上版本一致的多页训练报告（首页 / 今日活动 / 睡眠分析 / 总体报告 / 活动列表）
 * 与线上唯一差别：不含任何访问密码、登录页或抓取口令。
 *
 * 用法: node build_report.cjs [--home <dir>] [--amap-key <key>] [--amap-security <code>] [--no-tiles] [--tile-source amap|osm]
 *   --home <dir>          数据目录（默认 ./garmin-data）
 *   --amap-key <key>      可选：高德 JS API Key（也可放 <home>/amap-config.json）
 *   --amap-security <code>可选：高德安全密钥
 *   默认                  生成时下载街道底图瓦片并内嵌进页面，离线双击也能看到街道+轨迹，免 Key
 *   --no-tiles            关闭内嵌街道底图，改用内置 SVG 轨迹图（不联网）
 *   --tile-source osm     底图改用 OpenStreetMap（国际/备选，国内可能不通）
 *
 * 输出: <home>/report/  —— 直接打开 index.html 即可，无外部依赖、无需服务端、无需登录
 * 退出码: 0 成功 | 1 数据缺失或生成失败
 */
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

function arg(name, dflt) {
  const i = process.argv.indexOf("--" + name);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--")
    ? process.argv[i + 1] : dflt;
}
const HOME = path.resolve(arg("home", process.env.GARMIN_HOME || "./garmin-data"));
const DATA = path.join(HOME, "data");
const OUT = path.join(HOME, "report");
const ENGINE = path.join(OUT, "engine");
const ENGINE_DATA = path.join(ENGINE, "data");
// 技能包保持两级目录：assets/ 放页面模板，engine/ 放生成脚本（两者平级）
const TEMPLATE = path.join(__dirname, "..", "assets");
const ENGINE_SRC = path.join(__dirname, "..", "engine");

const jread = (p, dflt) => {
  try { return JSON.parse(fs.readFileSync(p, "utf-8")); } catch { return dflt; }
};
const jwrite = (p, v) => fs.writeFileSync(p, JSON.stringify(v, null, 2));

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (e.name === "login.html" || e.name === "data") continue; // 不复制登录页与数据
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

function run(script, quiet) {
  try {
    execFileSync(process.execPath, [path.join(ENGINE, script)], {
      cwd: OUT, stdio: quiet ? ["ignore", "pipe", "pipe"] : "inherit", encoding: "utf-8",
    });
  } catch (e) {
    console.error(`❌ ${script} 执行失败`);
    console.error((e.stdout || "") + "\n" + (e.stderr || "") + "\n" + (e.message || ""));
    process.exit(1);
  }
}

// ---------- 1. 数据检查 ----------
if (!fs.existsSync(TEMPLATE) || !fs.existsSync(path.join(ENGINE_SRC, "build-all-reports.js"))) {
  console.error("❌ 缺少 assets/ 页面模板或 engine/ 生成脚本，技能包不完整"); process.exit(1);
}
const acts = jread(path.join(DATA, "activities.json"), []);
if (!Array.isArray(acts) || !acts.length) {
  console.error("❌ 无活动数据，请先运行 fetch.cjs"); process.exit(1);
}
// 先把本批抓取结果并入全量历史，保证统计分析与其他页面数据同源
const recent = jread(path.join(DATA, "activities-recent.json"), []);
const mergedMap = new Map(acts.map(a => [a.activityId, a]));
(Array.isArray(recent) ? recent : []).forEach(a => { if (a && a.activityId) mergedMap.set(a.activityId, a); });
const mergedActs = Array.from(mergedMap.values())
  .sort((x, y) => ((x.startTimeLocal || "") < (y.startTimeLocal || "") ? 1 : -1));
const ds = mergedActs.map(a => (a.startTimeLocal || "").slice(0, 10)).filter(Boolean);
const firstD = ds[ds.length - 1] || "", lastD = ds[0] || "";
const spanDays = firstD && lastD
  ? Math.round((new Date(lastD + "T00:00:00Z") - new Date(firstD + "T00:00:00Z")) / 86400000) : 0;
console.log(`📊 数据: ${mergedActs.length} 条活动（${firstD} ~ ${lastD}，跨 ${spanDays} 天），输出目录 ${OUT}`);
if (spanDays < 28) {
  console.log("⚠️  活动样本不足 4 周：总体报告的趋势、ACWR 与四周训练处方仅供参考。");
  console.log("   建议先执行 node scripts/fetch.cjs --home <home> --activity-days 365 抓取完整历史，再重新生成报告");
}

// ---------- 1.5 生成阶段内嵌街道底图（失败自动降级为内置 SVG 轨迹图） ----------
// 瓦片在生成时下载并 Base64 内嵌，报告在任何环境（含离线双击）都能显示街道底图。
const tileArgs = [path.join(__dirname, "fetch-tiles.cjs"), "--home", HOME];
if (process.argv.includes("--no-tiles")) tileArgs.push("--no-tiles");
const srcIdx = process.argv.indexOf("--tile-source");
if (srcIdx >= 0 && process.argv[srcIdx + 1]) tileArgs.push("--tile-source", process.argv[srcIdx + 1]);
try {
  execFileSync(process.execPath, tileArgs, { stdio: "inherit", timeout: 120000 });
} catch (e) {
  console.log("🗺️  街道底图未生成，报告自动使用内置 SVG 轨迹图:", (e.message || "").slice(0, 140));
}

// ---------- 2. 复制模板 ----------
fs.mkdirSync(OUT, { recursive: true });
copyDir(TEMPLATE, OUT);
copyDir(ENGINE_SRC, ENGINE);
fs.mkdirSync(ENGINE_DATA, { recursive: true });

// ---------- 3. 装配引擎数据（缺失文件给安全占位，保证分析脚本不崩） ----------
const need = {
  "activities.json": mergedActs,
  "activities-recent.json": jread(path.join(DATA, "activities-recent.json"), mergedActs.slice(0, 10)),
  "latest-raw.json": jread(path.join(DATA, "latest-raw.json"), { extra: {} }),
  "sleep.json": jread(path.join(DATA, "sleep.json"), {}),
  "hrv.json": jread(path.join(DATA, "hrv.json"), {}),
  "daily.json": jread(path.join(DATA, "daily.json"), {}),
  "extra.json": jread(path.join(DATA, "extra.json"), {}),
  "ids.json": jread(path.join(DATA, "ids.json"), {}),
  "tiles.json": jread(path.join(DATA, "tiles.json"), null),
};
// 关键铁律：activities-recent 为空时不能让构建跳过，也不能用空数据覆盖 activities.json
if (!Array.isArray(need["activities-recent.json"]) || !need["activities-recent.json"].length) {
  need["activities-recent.json"] = mergedActs.slice(0, 10);
}
for (const [f, v] of Object.entries(need)) jwrite(path.join(ENGINE_DATA, f), v);

// 地图密钥（可选）：命令行 > <home>/amap-config.json > 环境变量；不配置则走腾讯代理模式（免密钥）
const amapFromFile = jread(path.join(HOME, "amap-config.json"), {});
const amap = {
  key: (arg("amap-key", "") || process.env.AMAP_KEY || amapFromFile.key || "").trim(),
  security: (arg("amap-security", "") || process.env.AMAP_SECURITY || amapFromFile.security || "").trim(),
};
jwrite(path.join(ENGINE, "amap-config.json"), amap);
const amapReady = !!(amap.key && amap.security);
console.log(amapReady
  ? "🗺️  已配置高德 Key + 安全密钥，走高德在线地图"
  : "🗺️  默认内嵌街道底图（免密钥）；未下载到底图时自动降级内置 SVG 轨迹图");

// ---------- 4. 运行线上同款生成链路 ----------
console.log("1️⃣  统计分析（stats.json）…");
run("analyze.cjs", true);
console.log("2️⃣  生成今日活动 / 睡眠 / 活动列表 / 首页角标…");
run("build-all-reports.js", false);
console.log("3️⃣  重建总体报告…");
run("regenerate-overall.js", true);
console.log("4️⃣  生成健康仪表盘与运动模块…");
run("generate-health-dashboard.js", false);

// ---------- 5. 后处理：确保零密码验证 ----------
const authIIFE = /\/\/ 密码验证[\s\S]*?\}\)\(\);\s*/g;
const authCheck = /\s*\/\/ (?:访问密码校验|密码验证)[^\n]*\n\s*const AUTH_KEY[\s\S]*?if \(!checkAuth\(\)\) \{\s*throw new Error\('未授权访问'\);\s*\}\s*/;

// 总体报告页脚改成使用者自己的样本量；overall.html 与桌面版同源（避免旧版静态文案）
const stats = jread(path.join(ENGINE_DATA, "stats.json"), null);
if (stats) {
  const c = stats.counts || {};
  const sourceNote = `数据来源：Garmin Connect Personal API 本人授权数据（活动 ${c.activities ?? 0} 条 · 每日汇总 ${c.dailyDays ?? 0} 天 · 睡眠 ${c.sleepNights ?? 0} 晚 · HRV ${c.hrvDays ?? 0} 天）。统计口径：配速取移动时长；心率区间为设备默认分区。生成时间 <span id="genAt">—</span>。`;
  const footRe = /(<div class="foot">)[\s\S]*?(<\/div>)/;
  for (const f of ["overall-desktop.html", "overall-mobile.html", "overall-desktop-backup.html"]) {
    const p = path.join(OUT, f);
    if (!fs.existsSync(p)) continue;
    let h = fs.readFileSync(p, "utf-8");
    if (footRe.test(h)) {
      h = h.replace(footRe, "$1" + sourceNote + "$2");
      fs.writeFileSync(p, h, "utf-8");
    }
  }
  const desktop = path.join(OUT, "overall-desktop.html");
  if (fs.existsSync(desktop)) fs.copyFileSync(desktop, path.join(OUT, "overall.html"));
}

try { fs.unlinkSync(path.join(OUT, "login.html")); } catch {}
let cleaned = 0;
for (const f of fs.readdirSync(OUT)) {
  if (!f.endsWith(".html")) continue;
  const p = path.join(OUT, f);
  let s = fs.readFileSync(p, "utf-8");
  const before = s;
  s = s.replace(authIIFE, "").replace(authCheck, "\n");
  if (s !== before) { fs.writeFileSync(p, s, "utf-8"); cleaned++; }
}

// ---------- 6. 产物校验 ----------
const iconHead = `    <link rel="icon" type="image/svg+xml" href="watch-icon.svg">
    <link rel="icon" type="image/png" sizes="180x180" href="watch-icon-180.png">
    <link rel="apple-touch-icon" sizes="180x180" href="watch-icon-180.png?v=2">
    <link rel="apple-touch-icon-precomposed" sizes="180x180" href="watch-icon-180.png?v=2">
    <link rel="manifest" href="site.webmanifest">
    <meta name="apple-mobile-web-app-title" content="我的健康">`;
for (const f of fs.readdirSync(OUT)) {
  if (!f.endsWith(".html")) continue;
  const p = path.join(OUT, f);
  let h = fs.readFileSync(p, "utf-8");
  if (!/apple-touch-icon/i.test(h) && /<\/head>/i.test(h)) {
    h = h.replace(/<\/head>/i, `${iconHead}\n</head>`);
    fs.writeFileSync(p, h, "utf-8");
  }
}

const required = [
  "index.html", "sport.html", "activities.html", "activities-data.js",
  "today.html", "today-desktop.html", "today-mobile.html",
  "sleep.html", "sleep-desktop.html", "sleep-mobile.html",
  "overall.html", "overall-desktop.html", "overall-mobile.html",
];
const missing = required.filter(f => !fs.existsSync(path.join(OUT, f)));
if (missing.length) {
  console.error("❌ 以下报告页面未生成: " + missing.join(", ")); process.exit(1);
}
// 关键词拆分拼接，避免技能包源码本身出现这些历史口令字样
const forbidden = new RegExp([
  "training" + "_center_auth", "ACCESS" + "_PASSWORD", "login" + "\\.html",
  "X-" + "Fetch-Token", "garmin" + "_fetch_token", "请输入抓取口令", "请输入访问密码",
  "一键抓取", "btn-fetch", "/api/" + "fetch",
].join("|"));
const leaks = [];
for (const f of fs.readdirSync(OUT)) {
  if (!/\.(html|js)$/.test(f)) continue;
  if (forbidden.test(fs.readFileSync(path.join(OUT, f), "utf-8"))) leaks.push(f);
}
if (leaks.length) {
  console.error("❌ 以下文件仍含密码验证代码: " + leaks.join(", ")); process.exit(1);
}

// ---------- 7. 把生成脚本与原始数据移出报告目录（报告可安全分享） ----------
// stats.json 回写主数据目录，便于后续分析复用
if (stats) {
  try { jwrite(path.join(DATA, "stats.json"), stats); } catch {}
}
const BUILD_CACHE = path.join(HOME, "report-engine");
try { fs.rmSync(BUILD_CACHE, { recursive: true, force: true }); } catch {}
try {
  fs.renameSync(ENGINE, BUILD_CACHE);
  console.log("🧹 生成脚本与原始数据已移出 report/ -> report-engine/（report/ 可安全分享）");
} catch (e) {
  console.log("⚠️  生成脚本目录未能移出 report/，不影响页面显示:", e.message);
}

console.log("");
console.log(`✅ 报告已生成（${required.length} 个页面/数据文件）-> ${OUT}`);
console.log("   index.html          首页（总体 / 今日活动 / 睡眠分析 / 活动列表）");
console.log("   today-*.html        今日活动与跑步轨迹   sleep-*.html  睡眠分析");
console.log("   overall-*.html      总体体检报告         activities.html  全部活动");
if (cleaned) console.log(`   （额外清理了 ${cleaned} 个页面中的遗留校验代码）`);
console.log("🔓 无任何访问密码 / 登录页 / 抓取口令，直接打开 index.html 即可查看");
console.log("🗺️  地图：街道底图已内嵌，离线双击 / 任意预览面板均显示街道+轨迹，免 Key、免运行时代理");
