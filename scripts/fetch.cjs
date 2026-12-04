/**
 * Garmin 数据抓取（官方 Personal API Key 版）—— 与完整版报告同源的数据链路
 *   无需浏览器、无需账号密码、无需登录助手。核心逻辑零 npm 依赖（Node 18+ 内置 fetch）。
 *
 * 用法: node fetch.cjs [--home <dir>] [--key <apiKey>] [--days <n>] [--activity-days <n>]
 *   --home <dir>          数据目录（默认 ./garmin-data）
 *   --key <key>           Personal API Key（也可用环境变量 GARMIN_API_KEY
 *                         或 <home>/garmin-api-config.json 的 apiKey 字段）
 *   --days <n>            生理指标（睡眠 / HRV / 每日摘要）抓取最近 n 天（默认 14）
 *   --activity-days <n>   活动历史抓取最近 n 天（默认 365，分页拉全）
 *                         总体体检需要 12 周趋势与负荷基线，首次使用务必保留一整年窗口
 *
 * 抓取内容：
 *   1. 活动历史（默认近 365 天，分页拉全）+ 最新活动明细（GPS 轨迹；可选 FIT 兜底）
 *   2. 睡眠（按日增量合并）
 *   3. HRV（按日增量合并）
 *   4. 每日摘要（步数 / 静息心率 / 压力 / Body Battery 等，按日增量合并）
 *
 * 输出（与 analyze.cjs / build_report.cjs 契约一致）:
 *   data/activities.json         活动历史（按 activityId 去重合并，新→旧排序）
 *   data/activities-recent.json  本批活动
 *   data/latest-raw.json        活动明细原始响应（报告里的轨迹数据源）
 *   data/sleep.json / hrv.json / daily.json   按日增量合并
 *
 * 失败安全: 抓取失败绝不覆写已有数据，仅写 data/latest-failed.json。
 * 退出码: 0 成功 | 1 抓取失败（数据未改动） | 2 配置/API Key 问题
 *
 * 可选依赖（仅用于 Personal API 未开放 details 端点时解析 FIT 轨迹）：
 *   npm install @garmin/fitsdk adm-zip
 *   未安装时自动跳过，报告其余部分不受影响。
 */
const path = require("path");
const fs = require("fs");

// ---------- 参数 ----------
function arg(name, dflt) {
  const i = process.argv.indexOf("--" + name);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--")
    ? process.argv[i + 1] : dflt;
}
const HOME = path.resolve(arg("home", process.env.GARMIN_HOME || "./garmin-data"));
const DAYS = Math.max(1, parseInt(arg("days", "14"), 10) || 14);
// 活动历史与生理指标用两个独立窗口：总体报告需要足够长的活动样本
const ACTIVITY_DAYS = Math.max(1, parseInt(arg("activity-days", "365"), 10) || 365);
const OUT = path.join(HOME, "data");
fs.mkdirSync(OUT, { recursive: true });

const CFG_PATH = path.join(HOME, "garmin-api-config.json");
const TOKEN_CACHE = path.join(OUT, ".token-cache.json");
const w = (f, v) => fs.writeFileSync(path.join(OUT, f), typeof v === "string" ? v : JSON.stringify(v, null, 2));

// ---------- API Key（优先级：--key > 环境变量 > 配置文件） ----------
function loadKey() {
  let key = (arg("key", "") || process.env.GARMIN_API_KEY || "").trim();
  if (!key && fs.existsSync(CFG_PATH)) {
    try { key = ((JSON.parse(fs.readFileSync(CFG_PATH, "utf-8")) || {}).apiKey || "").trim(); } catch {}
  }
  if (!key || /PASTE|your-|在此|填入|<|>/i.test(key)) {
    console.log("❌ 未找到 Personal API Key");
    console.log("   请先到 Garmin Connect 创建自己的 API Key（1 分钟，一次性）：");
    console.log("     中国站: https://connect.garmin.cn/app/settings/personalApiToken");
    console.log("     国际站: https://connect.garmin.com/app/settings/personalApiToken");
    console.log("   创建后通过 --key 传入，或写入 " + CFG_PATH + " 的 apiKey 字段。");
    console.log("   详细步骤见 references/get-api-key.md");
    process.exit(2);
  }
  return key;
}

// ---------- 令牌（24h JWT，本地缓存自动续） ----------
const HOSTS = ["https://personal.connectapi.garmin.cn", "https://personal.connectapi.garmin.com"];

function decodeExp(jwt) {
  try {
    const payload = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString("utf8"));
    return payload.exp ? payload.exp * 1000 : 0;
  } catch { return 0; }
}

async function getToken(apiKey) {
  try {
    if (fs.existsSync(TOKEN_CACHE)) {
      const c = JSON.parse(fs.readFileSync(TOKEN_CACHE, "utf-8"));
      if (c.token && c.expiresAt > Date.now() + 3600e3 && c.host) return c;
    }
  } catch {}
  for (const host of HOSTS) {
    try {
      const r = await fetch(`${host}/personalapitoken-service/personal-api/personal-api-key/token`, {
        method: "POST", headers: { Authorization: `ApiKey ${apiKey}` },
      });
      const text = ((await r.text()) || "").trim().replace(/^"|"$/g, "");
      if (r.ok && text.split(".").length === 3) {
        const t = { token: text, expiresAt: decodeExp(text) || (Date.now() + 23 * 3600e3), host };
        fs.writeFileSync(TOKEN_CACHE, JSON.stringify(t));
        console.log(`TOKEN ok @ ${host.replace("https://", "")}，有效期至 ${new Date(t.expiresAt).toLocaleString("zh-CN")}`);
        return t;
      }
      console.log(`  token @ ${host.replace("https://", "")} -> HTTP ${r.status}`);
    } catch (e) {
      console.log(`  token @ ${host.replace("https://", "")} 网络错误: ${e.message}`);
    }
  }
  return null;
}

// ---------- HTTP ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function apiGet(token, p, { raw = false, retry = true } = {}) {
  const url = p.startsWith("http") ? p : `${token.host}${p}`;
  const headers = { Authorization: `Bearer ${token.token}`, Accept: raw ? "*/*" : "application/json" };
  let r = await fetch(url, { headers });
  if (r.status === 429) {
    const wait = Math.min(parseInt(r.headers.get("retry-after") || "10", 10), 60);
    console.log(`  429 限流，等待 ${wait}s…`);
    await sleep(wait * 1000);
    r = await fetch(url, { headers });
  }
  if (r.status === 401 && retry) {
    try { fs.unlinkSync(TOKEN_CACHE); } catch {}
    const fresh = await getToken(loadKey());
    if (fresh) return apiGet(fresh, p, { raw, retry: false });
  }
  return r;
}

async function apiGetJSON(token, p) {
  const r = await apiGet(token, p);
  const text = await r.text();
  let body = null;
  try { body = JSON.parse(text); } catch {}
  return { status: r.status, body, text };
}

// ---------- FIT → GPS 轨迹（可选依赖，缺失时静默降级） ----------
function fitToPolyline(fitBuf) {
  const { Decoder, Stream } = require("@garmin/fitsdk");
  const decoder = new Decoder(Stream.fromByteArray(new Uint8Array(fitBuf)));
  const records = (decoder.read().messages || {}).records || [];
  const SEMI = 180 / Math.pow(2, 31);
  return records.map((rec) => {
    const la = typeof rec.positionLat === "number" ? rec.positionLat : (rec.positionLat && rec.positionLat.value);
    const lo = typeof rec.positionLong === "number" ? rec.positionLong : (rec.positionLong && rec.positionLong.value);
    if (typeof la !== "number" || typeof lo !== "number") return null;
    return { lat: la * SEMI, lon: lo * SEMI, valid: true };
  }).filter(Boolean);
}

function buildDetailsBody(activityId, polyline) {
  const lats = polyline.map(p => p.lat), lons = polyline.map(p => p.lon);
  return JSON.stringify({
    activityId, measurementCount: polyline.length, geoPolylineDTO: {
      startPoint: polyline[0], endPoint: polyline[polyline.length - 1],
      minLat: Math.min(...lats), maxLat: Math.max(...lats),
      minLon: Math.min(...lons), maxLon: Math.max(...lons), polyline,
    }, detailsAvailable: true,
  });
}

async function downloadFitPolyline(token, activityId) {
  try {
    const r = await apiGet(token, `/download-service/files/activity/${activityId}`, { raw: true });
    if (!r.ok) return null;
    const AdmZip = require("adm-zip");
    const zip = new AdmZip(Buffer.from(await r.arrayBuffer()));
    const entry = zip.getEntries().find(e => /\.fit$/i.test(e.entryName) && !e.isDirectory);
    if (!entry) return null;
    const poly = fitToPolyline(entry.getData());
    return poly.length > 1 ? poly : null;
  } catch (e) {
    console.log("  FIT 轨迹解析跳过（可选依赖未安装或格式不支持）:", e.message);
    return null;
  }
}

// ---------- 睡眠归一化（值统一存 JSON 字符串） ----------
function normalizeSleep(resp, date) {
  if (!resp) return null;
  let dto = null;
  if (resp.dailySleepDTO) dto = resp.dailySleepDTO;
  else if (typeof resp.sleepTimeSeconds === "number") dto = resp;
  else if (Array.isArray(resp)) dto = resp.find(r => r && (r.calendarDate === date || (r.sleepTimeSeconds || 0) > 0)) || null;
  if (dto && dto.sleepTimeSeconds > 0) return JSON.stringify({ dailySleepDTO: dto });
  return null;
}

function mergeDaily(file, fresh) {
  let all = {};
  try { if (fs.existsSync(file)) all = JSON.parse(fs.readFileSync(file, "utf-8")); } catch { all = {}; }
  // 历史遗留的对象值统一转为字符串，保证分析脚本可解析
  for (const [k, v] of Object.entries(all)) {
    if (typeof v !== "string") { try { all[k] = JSON.stringify(v); } catch {} }
  }
  const before = Object.keys(all).length;
  Object.assign(all, fresh);
  fs.writeFileSync(file, JSON.stringify(all));
  return [Object.keys(fresh).length, Object.keys(all).length, before];
}

// ---------- 主流程 ----------
(async () => {
  const apiKey = loadKey();
  const token = await getToken(apiKey);
  if (!token) {
    console.log("❌ 令牌获取失败：API Key 无效、已过期或已被撤销");
    console.log("   请到 https://connect.garmin.cn/app/settings/personalApiToken 检查或重建密钥后重试");
    w("latest-failed.json", { stage: "token", at: new Date().toISOString() });
    process.exit(2);
  }

  const dates = Array.from({ length: DAYS }, (_, i) =>
    new Date(Date.now() - i * 86400000).toISOString().slice(0, 10));
  // 活动历史独立用长窗口：总体体检需要 12 周趋势、ACWR 慢性负荷与配速基线
  const activityStart = new Date(Date.now() - (ACTIVITY_DAYS - 1) * 86400000).toISOString().slice(0, 10);

  // ===== 1. 活动历史（长窗口 + 分页拉全，单次最多 40 页 / 2000 条） =====
  const PAGE = 50, MAX_PAGES = 40;
  let list = null, acts = [], pages = 0, useStartDate = true;
  for (let page = 0; page < MAX_PAGES; page++) {
    const q = `/activitylist-service/activities/search/activities?start=${page * PAGE}&limit=${PAGE}`
      + (useStartDate ? `&startDate=${activityStart}` : "");
    let r;
    try { r = await apiGetJSON(token, q); }
    catch (e) { console.log(`  活动列表第 ${page + 1} 页异常: ${e.message}`); break; }
    if (!list) list = r;
    const batch = Array.isArray(r.body) ? r.body
      : (r.body && Array.isArray(r.body.activities) ? r.body.activities : []);
    // 少数账号不接受很早的 startDate：首页取不到时回退为无日期的纯分页
    if (page === 0 && (r.status !== 200 || !batch.length) && useStartDate) {
      console.log(`  startDate=${activityStart} 未取到活动，回退为无日期分页`);
      useStartDate = false; list = null; acts = []; page = -1;
      await sleep(150); continue;
    }
    if (r.status !== 200 || !batch.length) break;
    acts = acts.concat(batch);
    pages++;
    const oldest = (batch[batch.length - 1]?.startTimeLocal || "").slice(0, 10);
    if (batch.length < PAGE || (oldest && oldest <= activityStart)) break;
    await sleep(150);
  }
  if (!list) list = { status: 0, text: "" };
  // 分页边界去重，按时间倒序（后续「最新活动明细」依赖 acts[0]）
  const seen = new Set();
  acts = acts.filter(a => {
    if (!a || !a.activityId || seen.has(a.activityId)) return false;
    seen.add(a.activityId); return true;
  }).sort((x, y) => ((x.startTimeLocal || "") < (y.startTimeLocal || "") ? 1 : -1));
  console.log(`list: HTTP ${list.status}，本批活动 ${acts.length} 条（活动窗口 ${ACTIVITY_DAYS} 天 / ${pages} 页；生理指标窗口 ${DAYS} 天）`);

  const actPath = path.join(OUT, "activities.json");
  let history = [];
  try { history = JSON.parse(fs.readFileSync(actPath, "utf-8")); } catch {}
  if (!Array.isArray(history)) history = [];

  let reuseRaw = false;
  if (!acts.length) {
    if (!history.length) {
      w("latest-failed.json", { stage: "list", list });
      console.log(list.status === 401 || list.status === 403
        ? "❌ API 鉴权失败（Key 无效/过期），请更新 API Key 后重试"
        : "❌ 抓取失败，未改动已有数据（现场存 data/latest-failed.json）");
      process.exit(1);
    }
    console.log(`ℹ️  近 ${ACTIVITY_DAYS} 天无新活动：沿用历史数据重建报告，不覆写轨迹原始文件`);
    acts = history.slice(0, 1);
    reuseRaw = true;
  }

  // ===== 2. 最新活动明细（轨迹是报告唯一依赖） =====
  let raw = null;
  if (!reuseRaw) {
    const id = acts[0].activityId;
    const probes = {
      summary: `/activity-service/activity/${id}`,
      details: `/activity-service/activity/${id}/details?maxChartSize=2000&maxPolylineSize=4000`,
      splits: `/activity-service/activity/${id}/splits`,
      hrZones: `/activity-service/activity/${id}/hrTimeInZones`,
      weather: `/activity-service/activity/${id}/weather`,
      typedSplits: `/activity-service/activity/${id}/typedsplits`,
    };
    const extra = {};
    for (const [k, u] of Object.entries(probes)) {
      const r = await apiGet(token, u);
      extra[k] = { status: r.status, body: await r.text() };
      console.log(`  ${k}: ${r.status} len=${extra[k].body.length}`);
      await sleep(250);
    }
    let hasTrack = false;
    try {
      const det = JSON.parse(extra.details.body);
      hasTrack = !!(det && det.geoPolylineDTO && det.geoPolylineDTO.polyline && det.geoPolylineDTO.polyline.length > 1);
    } catch {}
    if (!hasTrack) {
      console.log("  details 未返回轨迹，尝试 FIT 兜底…");
      const poly = await downloadFitPolyline(token, id);
      if (poly) {
        extra.details = { status: 200, body: buildDetailsBody(id, poly) };
        console.log(`  ✅ FIT 轨迹解析成功：${poly.length} 点`);
      } else {
        console.log("  ⚠️ 无 GPS 轨迹，报告中的轨迹卡片将显示占位（不影响其他数据）");
      }
    }
    raw = { csrfFound: true, listStatus: list.status, listLen: list.text.length, acts, extra, id };
  }

  // ===== 3. 睡眠 / HRV / 每日摘要（增量合并，单项失败不影响整体） =====
  const sleepNew = {}, hrvNew = {}, dailyNew = {};
  for (const d of dates) {
    try {
      const s = await apiGetJSON(token, `/sleep-service/sleep/dailySleep?date=${d}`);
      const norm = s.status === 200 ? normalizeSleep(s.body, d) : null;
      if (norm) sleepNew[d] = norm;
    } catch (e) { console.log(`  sleep ${d} 跳过: ${e.message}`); }
    await sleep(250);
    try {
      const h = await apiGetJSON(token, `/hrv-service/hrv/${d}`);
      if (h.status === 200 && h.body && h.body.hrvSummary && h.body.hrvSummary.lastNightAvg != null) {
        hrvNew[d] = JSON.stringify(h.body);
      }
    } catch (e) { console.log(`  hrv ${d} 跳过: ${e.message}`); }
    await sleep(250);
    try {
      const q = await apiGetJSON(token, `/usersummary-service/usersummary/daily?calendarDate=${d}`);
      if (q.status === 200 && q.body && (q.body.calendarDate || q.body.totalSteps != null || q.body.wellnessKilocalories != null)) {
        dailyNew[d] = JSON.stringify(q.body);
      }
    } catch (e) { console.log(`  daily ${d} 跳过: ${e.message}`); }
    await sleep(250);
  }

  // ===== 4. 一次性落盘（全部成功才写，避免半截数据） =====
  const byId = new Map(history.map(a => [a.activityId, a]));
  for (const a of acts) byId.set(a.activityId, a);
  const all = Array.from(byId.values()).sort((x, y) => (x.startTimeLocal < y.startTimeLocal ? 1 : -1));

  w("activities.json", all);
  w("activities-recent.json", acts);
  if (raw) w("latest-raw.json", raw);
  const [sn, st] = mergeDaily(path.join(OUT, "sleep.json"), sleepNew);
  const [hn, ht] = mergeDaily(path.join(OUT, "hrv.json"), hrvNew);
  const [dn, dt] = mergeDaily(path.join(OUT, "daily.json"), dailyNew);

  const firstD = (all[all.length - 1]?.startTimeLocal || "").slice(0, 10);
  const lastD = (all[0]?.startTimeLocal || "").slice(0, 10);
  console.log(`✅ 活动: 本批 ${acts.length} 条 → 历史共 ${all.length} 条（${firstD} ~ ${lastD}）`);
  if (firstD && firstD === lastD) {
    console.log("⚠️  活动样本只覆盖一天：总体报告的趋势与四周处方仅供参考。");
    console.log("   请执行 node scripts/fetch.cjs --home <home> --activity-days 365 抓取完整历史后重建报告");
  }
  console.log(`✅ 睡眠 ${sn} 天 → 共 ${st} 天 ｜ HRV ${hn} 天 → 共 ${ht} 天 ｜ 每日摘要 ${dn} 天 → 共 ${dt} 天`);
  console.log("SAVED -> data/*.json");
  console.log("DONE");
})().catch((e) => {
  console.log("❌ 抓取异常:", e.message);
  try { w("latest-failed.json", { stage: "exception", error: e.message, at: new Date().toISOString() }); } catch {}
  process.exit(1);
});
