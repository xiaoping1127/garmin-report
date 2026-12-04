/**
 * 训练数据分析：负荷(ACWR)、配速/心率趋势、受伤风险、睡眠恢复
 * 用法: node analyze.cjs [--home <dir>]
 * 输出: stdout 打印 Markdown 分析结论；同时写 <home>/data/analysis.json
 */
const fs = require("fs");
const path = require("path");

function argVal(name, envName, dflt) {
  const i = process.argv.indexOf("--" + name);
  if (i >= 0 && process.argv[i + 1]) return process.argv[i + 1];
  if (process.env[envName]) return process.env[envName];
  return dflt;
}
const HOME = path.resolve(argVal("home", "GARMIN_HOME", path.join(process.cwd(), "garmin-data")));
const DATA = path.join(HOME, "data");

function readJson(f, dflt) {
  const p = path.join(DATA, f);
  if (!fs.existsSync(p)) return dflt;
  try { return JSON.parse(fs.readFileSync(p, "utf-8")); } catch { return dflt; }
}

const acts = readJson("activities.json", []);
const sleepRaw = readJson("sleep.json", {});
if (!acts.length) {
  console.log("❌ data/activities.json 为空，请先运行 fetch.cjs 抓取数据");
  process.exit(1);
}

// ---------- 活动整理（以跑步类为主） ----------
const isRun = (a) => /run|jog|trail|hike|walk/i.test((a.activityType?.typeKey || "") + " " + (a.activityName || ""));
const A = acts.map((a) => {
  const dist = a.distance || 0;
  const dur = a.movingDuration || a.duration || 0;
  return {
    id: a.activityId,
    date: (a.startTimeLocal || "").slice(0, 10),
    time: (a.startTimeLocal || "").slice(11, 16),
    type: a.activityType?.typeKey || "?",
    name: a.activityName || "",
    run: isRun(a),
    dur, dist,
    paceSec: dist > 0 ? dur / (dist / 1000) : null,
    hr: a.averageHR || null,
    maxHR: a.maxHR || null,
    cad: a.averageRunningCadenceInStepsPerMinute ? Math.round(a.averageRunningCadenceInStepsPerMinute) : null,
    load: a.activityTrainingLoad || 0,
    teAe: a.aerobicTrainingEffect || null,
    teAn: a.anaerobicTrainingEffect || null,
    elev: a.elevationGain || 0,
    cal: a.calories || 0,
  };
}).filter(a => a.date).sort((x, y) => (x.date < y.date ? 1 : -1));

const runs = A.filter(a => a.run);
const latest = runs[0] || A[0];

// ---------- 负荷与 ACWR ----------
const now = Date.now();
const dayMs = 86400000;
const loadDays = (n) => A.filter(a => now - new Date(a.date + "T12:00:00").getTime() < n * dayMs).reduce((s, a) => s + (a.load || 0), 0);
const acute = Math.round(loadDays(7));
const chronic = Math.round(loadDays(28) / 4); // 28天周均
const acwr = chronic > 0 ? Math.round((acute / chronic) * 100) / 100 : null;
const acwrLabel = acwr == null ? "数据不足" :
  acwr < 0.8 ? "偏低（训练量不足）" :
  acwr <= 1.3 ? "理想区间" :
  acwr <= 1.5 ? "偏高（注意疲劳）" : "过高（受伤风险升高）";

// 近 8 次负荷
const loadTrend = A.slice(0, 8).reverse().map(a => ({ date: a.date.slice(5), load: Math.round(a.load || 0) }));

// ---------- 配速 / 心率趋势（近 12 次跑步） ----------
const trend = runs.slice(0, 12).reverse().map(a => ({
  date: a.date.slice(5),
  paceSec: a.paceSec ? Math.round(a.paceSec) : null,
  hr: a.hr,
  dist: Math.round(a.dist / 100) / 10,
}));
const fmtPace = (sec) => sec == null ? "—" : `${Math.floor(sec / 60)}'${String(Math.round(sec % 60)).padStart(2, "0")}"`;

// 步频稳定性（近 10 次跑步）
const cads = runs.slice(0, 10).map(a => a.cad).filter(Boolean);
const cadMin = cads.length ? Math.min(...cads) : null;
const cadMax = cads.length ? Math.max(...cads) : null;

// ---------- 睡眠 ----------
const sleepDays = Object.keys(sleepRaw).sort();
const recentSleep = sleepDays.slice(-7).map((d) => {
  let s = {};
  try { s = typeof sleepRaw[d] === "string" ? JSON.parse(sleepRaw[d]) : sleepRaw[d]; } catch {}
  const dto = s.dailySleepDTO || {};
  return {
    date: d,
    totalMin: Math.round((dto.sleepTimeSeconds || 0) / 60),
    deepMin: Math.round((dto.deepSleepSeconds || 0) / 60),
    remMin: Math.round((dto.remSleepSeconds || 0) / 60),
    score: dto.overallSleepScore?.value ?? dto.sleepScores?.overall?.value ?? dto.sleepScore ?? null,
    start: dto.sleepStartTimestampLocal || null,
    end: dto.sleepEndTimestampLocal || null,
  };
}).filter(s => s.totalMin > 0);
const lastSleep = recentSleep[recentSleep.length - 1] || null;
const avgSleepMin = recentSleep.length ? Math.round(recentSleep.reduce((s, x) => s + x.totalMin, 0) / recentSleep.length) : null;
const avgSleepScore = (() => {
  const xs = recentSleep.map(s => s.score).filter(x => x != null);
  return xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null;
})();

// ---------- 受伤风险综合 ----------
const risks = [];
const tips = [];
if (acwr != null && acwr > 1.5) risks.push(`ACWR ${acwr} 超过 1.5，急慢性负荷比过高，受伤风险升高`);
else if (acwr != null && acwr > 1.3) risks.push(`ACWR ${acwr} 略高于理想区间，建议控制加量节奏`);
else if (acwr != null && acwr >= 0.8) tips.push(`ACWR ${acwr} 处于理想区间（0.8–1.3），负荷管理良好`);
if (cadMin != null && cadMax != null && cadMax - cadMin > 12) risks.push(`步频波动较大（${cadMin}–${cadMax} spm），下肢负荷不稳`);
else if (cadMin != null) tips.push(`步频稳定（${cadMin}–${cadMax} spm），有利于降低过劳伤风险`);
if (lastSleep && lastSleep.totalMin < 360) risks.push(`昨晚睡眠仅 ${Math.floor(lastSleep.totalMin / 60)}h${lastSleep.totalMin % 60}m，恢复不足会放大受伤风险`);
else if (lastSleep) tips.push(`昨晚睡眠 ${Math.floor(lastSleep.totalMin / 60)}h${lastSleep.totalMin % 60}m，恢复${lastSleep.totalMin >= 420 ? "充足" : "尚可"}`);

// 连续两天跑步提醒
const recent5 = runs.slice(0, 5);
for (let i = 0; i < recent5.length - 1; i++) {
  const gap = (new Date(recent5[i].date) - new Date(recent5[i + 1].date)) / dayMs;
  if (gap === 1 && recent5[i].dist > 8000 && recent5[i + 1].dist > 8000) {
    tips.push(`注意 ${recent5[i + 1].date} 与 ${recent5[i].date} 连续两天均跑 ${Math.round(recent5[i + 1].dist / 100) / 10}km+，中间穿插休息或减量更稳妥`);
    break;
  }
}
// ACWR > 1.5 本身就是强风险信号，必须直接定级为「较高」，
// 不能被"只命中 1 条风险"误算成「低-中」而给出"保持当前节奏"的建议。
const acwrCritical = acwr != null && acwr > 1.5;
const riskLevel = acwrCritical || risks.length >= 2 ? "较高" : risks.length === 1 ? "低-中" : "低";

// ---------- 输出 Markdown ----------
const km = (m) => (m / 1000).toFixed(2);
const md = [];
md.push(`## 📊 训练数据分析（${A[0].date} 更新，共 ${A.length} 条活动）`);
md.push("");
md.push(`### 最近一次${latest.run ? "跑步" : "活动"}（${latest.date}）`);
md.push(`- **${latest.name || latest.type}** ｜ ${km(latest.dist)} km ｜ ${Math.round(latest.dur / 60)} 分钟 ｜ 配速 ${fmtPace(latest.paceSec)}/km`);
md.push(`- 心率 ${latest.hr ?? "—"} / ${latest.maxHR ?? "—"} bpm ｜ 步频 ${latest.cad ?? "—"} spm ｜ 训练负荷 ${Math.round(latest.load || 0)}`);
md.push("");
md.push(`### 训练负荷（ACWR）`);
md.push(`- 急性负荷（近 7 天）**${acute}** ｜ 慢性负荷（近 28 天周均）**${chronic}** ｜ ACWR = **${acwr ?? "—"}** → ${acwrLabel}`);
md.push(`- 近 8 次负荷: ${loadTrend.map(x => `${x.date} ${x.load}`).join(" · ")}`);
md.push("");
md.push(`### 跑步趋势（近 ${trend.length} 次）`);
md.push(`- 配速: ${trend.map(x => `${x.date} ${fmtPace(x.paceSec)}`).join(" · ")}`);
md.push(`- 心率: ${trend.map(x => `${x.date} ${x.hr ?? "—"}`).join(" · ")}`);
md.push("");
if (recentSleep.length) {
  md.push(`### 睡眠与恢复（近 ${recentSleep.length} 天）`);
  if (lastSleep) md.push(`- 最近一晚（${lastSleep.date}）: ${Math.floor(lastSleep.totalMin / 60)}h${lastSleep.totalMin % 60}m ｜ 得分 ${lastSleep.score ?? "—"} ｜ 深睡 ${lastSleep.deepMin} 分 ｜ REM ${lastSleep.remMin} 分`);
  md.push(`- 均值: 时长 ${avgSleepMin ? Math.floor(avgSleepMin / 60) + "h" + (avgSleepMin % 60) + "m" : "—"} ｜ 得分 ${avgSleepScore ?? "—"}`);
  md.push("");
}
md.push(`### 受伤风险评估：${riskLevel}`);
for (const r of risks) md.push(`- ⚠️ ${r}`);
for (const t of tips) md.push(`- ✅ ${t}`);
md.push("");
md.push(`### 建议`);
if (acwrCritical) md.push(`- ACWR 已越过 1.5 危险线：接下来 3–7 天降量约 30–50%，以轻松跑/交叉训练为主，单次尽量控制在 6km 内；等 28 天慢性负荷追上、比值回落到 1.3 以下再恢复原量`);
else if (riskLevel === "较高") md.push(`- 近 3 天以轻松跑/交叉训练为主，单次控制在 6km 内，优先保证睡眠`);
else if (acwr != null && acwr < 0.8) md.push(`- 负荷偏低，可循序渐进增加周跑量（每周增幅 ≤ 10%）`);
else md.push(`- 保持当前节奏；若想上量，周增幅控制在 10% 以内并观察步频/心率变化`);
md.push(`- 睡眠建议保持 7 小时以上，深睡占比 20%+ 对恢复最有利`);

const mdText = md.join("\n");
console.log(mdText);

fs.writeFileSync(path.join(DATA, "analysis.json"), JSON.stringify({
  generatedAt: new Date().toISOString(),
  latest, acute, chronic, acwr, acwrLabel, loadTrend, trend,
  cadRange: cads.length ? [cadMin, cadMax] : null,
  sleep: { recent: recentSleep, last: lastSleep, avgMin: avgSleepMin, avgScore: avgSleepScore },
  risks, tips, riskLevel,
}, null, 2));
console.log("\n(saved -> data/analysis.json)");
