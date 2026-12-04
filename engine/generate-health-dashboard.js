/**
 * 生成健康仪表盘首页 + 独立运动模块。
 * 数据同源：daily.json / sleep.json / hrv.json / activities.json
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const DATA = path.join(__dirname, "data");
const OUT = ROOT;

const read = (name, fallback) => {
  try { return JSON.parse(fs.readFileSync(path.join(DATA, name), "utf-8")); } catch { return fallback; }
};
const unwrap = (v) => {
  if (v == null) return null;
  if (typeof v !== "string") return v;
  try { return JSON.parse(v); } catch { return null; }
};
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const pad = (n) => String(n).padStart(2, "0");
const round1 = (n) => Math.round(n * 10) / 10;
const fmt1 = (n) => n == null || !Number.isFinite(n) ? "—" : (Math.abs(n - Math.round(n)) < 0.05 ? String(Math.round(n)) : n.toFixed(1));
const fmtInt = (n) => n == null || !Number.isFinite(n) ? "—" : String(Math.round(n));
const fmtPct = (n) => n == null || !Number.isFinite(n) ? "—" : `${Math.round(n)}%`;
const fmtHours = (h) => h == null || !Number.isFinite(h) ? "—" : `${Math.floor(h)}:${pad(Math.round((h % 1) * 60))}`;
const fmtDate = (d) => d ? d.slice(5).replace("-", "/") : "—";
const fmtDateFull = (d) => d ? d.replace(/-/g, ".") : "—";
const dateKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (key, n) => {
  const d = new Date(key + "T00:00:00");
  d.setDate(d.getDate() + n);
  return dateKey(d);
};
const nowKey = () => {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const get = (t) => parts.find((p) => p.type === t)?.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
};
const nowLabel = () => {
  const parts = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date());
  const get = (t) => parts.find((p) => p.type === t)?.value;
  return `${get("month")}-${get("day")} ${get("hour")}:${get("minute")}`;
};

const dailyRaw = read("daily.json", {});
const sleepRaw = read("sleep.json", {});
const hrvRaw = read("hrv.json", {});
const activities = read("activities.json", []);

const allDates = Array.from(new Set([...Object.keys(dailyRaw), ...Object.keys(sleepRaw), ...Object.keys(hrvRaw)])).sort();
const latestDate = allDates[allDates.length - 1] || nowKey();

const records = allDates.map((date) => {
  const day = unwrap(dailyRaw[date]) || {};
  const sleep = unwrap(sleepRaw[date]) || {};
  const dto = sleep.dailySleepDTO || {};
  const hrv = unwrap(hrvRaw[date]) || {};
  const summary = hrv.hrvSummary || {};
  const totalH = dto.sleepTimeSeconds > 0 ? dto.sleepTimeSeconds / 3600 : null;
  const pctOf = (sec) => totalH && sec != null ? (sec / (totalH * 3600)) * 100 : null;
  return {
    date,
    rhr: day.restingHeartRate ?? null,
    sleepHR: dto.avgHeartRate ?? null,
    hrv: summary.lastNightAvg ?? null,
    hrvStatus: summary.status ?? null,
    hrvLow: summary.baseline?.balancedLow ?? null,
    hrvHigh: summary.baseline?.balancedUpper ?? null,
    battery: day.bodyBatteryMostRecentValue ?? day.bodyBatteryAtWakeTime ?? null,
    batterySleep: day.bodyBatteryDuringSleep ?? null,
    respiration: dto.averageRespirationValue ?? day.avgWakingRespirationValue ?? null,
    stress: day.averageStressLevel ?? null,
    sleepHours: totalH,
    score: dto.sleepScores?.overall?.value ?? null,
    deepPct: pctOf(dto.deepSleepSeconds),
    lightPct: pctOf(dto.lightSleepSeconds),
    remPct: pctOf(dto.remSleepSeconds),
    awakePct: pctOf(dto.awakeSleepSeconds),
    spo2: dto.averageSpO2Value ?? day.averageSpo2 ?? null,
    spo2Min: dto.lowestSpO2Value ?? day.lowestSpo2 ?? null,
  };
});

const valueRecords = (field) => records.filter((r) => r[field] != null);
const latestOf = (field) => {
  const list = valueRecords(field);
  if (!list.length) return null;
  const last = list[list.length - 1];
  return { ...last, value: last[field] };
};
const windowOf = (field, days, offset = 0) => {
  const end = addDays(latestDate, -offset);
  const start = addDays(end, -(days - 1));
  return records.filter((r) => r.date >= start && r.date <= end && r[field] != null).map((r) => r[field]);
};
const avgOf = (arr) => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null;

const health = {
  rhr: latestOf("rhr"),
  sleepHR: latestOf("sleepHR"),
  hrv: latestOf("hrv"),
  battery: latestOf("battery"),
  respiration: latestOf("respiration"),
  stress: latestOf("stress"),
  sleepHours: latestOf("sleepHours"),
  score: latestOf("score"),
  spo2: latestOf("spo2"),
};

const latestSleep = latestOf("sleepHours");
const stage = latestSleep || null;
const hrvStatusText = (status) => status === "BALANCED" ? "平衡" : status === "UNBALANCED" ? "失衡" : status === "LOW" ? "偏低" : "—";
const stressText = (v) => v == null ? "—" : v < 25 ? "放松" : v < 40 ? "正常" : v < 60 ? "偏高" : "高压力";
const recoveryStatus = (() => {
  const hrvOk = health.hrv?.hrvStatus === "BALANCED";
  const sleepOk = (health.score?.value ?? 0) >= 80;
  const batteryOk = (health.battery?.value ?? 0) >= 50;
  const poor = health.hrv?.hrvStatus === "UNBALANCED" || (health.score?.value ?? 100) < 60;
  if (poor) return { label: "恢复不足", tone: "warn", note: "HRV 或睡眠评分偏低，今天以恢复为主" };
  if (hrvOk && sleepOk) return { label: "恢复良好", tone: "good", note: `HRV ${hrvStatusText(health.hrv?.hrvStatus)}，睡眠 ${fmtInt(health.score?.value)} 分` };
  if (batteryOk) return { label: "恢复一般", tone: "mid", note: "身体电量尚可，注意补足睡眠" };
  return { label: "恢复一般", tone: "mid", note: "恢复信号一般，避免高强度" };
})();

const sortedActs = [...activities].sort((a, b) => (a.startTimeLocal < b.startTimeLocal ? 1 : -1));
const latestAct = sortedActs[0] || null;
const latestActDate = latestAct?.startTimeLocal?.slice(0, 10) || null;
const today = nowKey();
const actsIn = (days, offset = 0) => {
  const end = addDays(today, -offset);
  const start = addDays(end, -(days - 1));
  return sortedActs.filter((a) => a.startTimeLocal?.slice(0, 10) >= start && a.startTimeLocal?.slice(0, 10) <= end);
};
const loadOf = (list) => list.reduce((sum, a) => sum + (Number(a.activityTrainingLoad) || 0), 0);
const acts7 = actsIn(7);
const acts28 = actsIn(28);
const load7 = loadOf(acts7);
const load28 = loadOf(acts28);
const acwr = load28 > 0 ? (load7 / 7) / (load28 / 28) : null;
const weekActs = actsIn(7);
const weekKm = weekActs.reduce((s, a) => s + (a.distance || 0) / 1000, 0);
const recentActs = sortedActs.filter((a) => actsIn(14).includes(a));
const avgHRSource = recentActs.length ? recentActs : (latestAct ? [latestAct] : []);
const avgHR = avgHRSource.length ? Math.round(avgHRSource.reduce((s, a) => s + (a.averageHR || 0), 0) / avgHRSource.length) : null;
const avgHRNote = recentActs.length ? "近 14 天活动" : latestActDate ? `最后一次 ${fmtDate(latestActDate)}` : "暂无运动";

const daysSinceAct = latestActDate ? Math.max(0, Math.round((new Date(today + "T00:00:00") - new Date(latestActDate + "T00:00:00")) / 86400000)) : null;
const recoveryText = daysSinceAct == null ? "—" : daysSinceAct >= 3 ? "已恢复" : daysSinceAct >= 1 ? "恢复中" : "今日训练";
const recoveryNote = daysSinceAct == null ? "暂无运动记录" : daysSinceAct >= 3 ? `距上次运动 ${daysSinceAct} 天` : `上次运动 ${latestActDate ? fmtDate(latestActDate) : "—"}`;

const mean = (field, days, offset = 0) => avgOf(windowOf(field, days, offset));
const latestDateOf = (field) => latestOf(field)?.date ?? null;

const comparisons = [
  { field: "hrv", label: "夜间 HRV", unit: "ms", higherBetter: true, extra: hrvStatusText(health.hrv?.hrvStatus) },
  { field: "rhr", label: "静息心率", unit: "bpm", higherBetter: false },
  { field: "sleepHR", label: "夜间睡眠心率", unit: "bpm", higherBetter: false },
  { field: "sleepHours", label: "睡眠时长", unit: "h", higherBetter: true, fmt: (v) => v == null ? "—" : v.toFixed(1) },
  { field: "score", label: "睡眠评分", unit: "分", higherBetter: true },
  { field: "stress", label: "压力值", unit: "", higherBetter: false },
  { field: "respiration", label: "呼吸频率", unit: "次/分", higherBetter: false },
  { field: "spo2", label: "夜间血氧", unit: "%", higherBetter: true },
];

function spark(field, color, higherBetter) {
  const list = records.filter((r) => r[field] != null).slice(-30);
  if (list.length < 2) return "";
  const vals = list.map((r) => r[field]);
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const span = max - min || 1;
  const w = 120, h = 34, p = 3;
  const pts = vals.map((v, i) => {
    const x = p + (i * (w - p * 2)) / (vals.length - 1);
    const y = h - p - ((v - min) / span) * (h - p * 2);
    return [x, y];
  });
  const d = pts.map((q, i) => `${i ? "L" : "M"}${q[0].toFixed(1)},${q[1].toFixed(1)}`).join(" ");
  const last = pts[pts.length - 1];
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
    <path d="${d}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="2.6" fill="${color}"/>
  </svg>`;
}

function trendOf(c, avg7, prev7) {
  if (avg7 == null || prev7 == null) return { text: "样本不足", tone: "flat" };
  const diff = avg7 - prev7;
  if (Math.abs(diff) < 0.05) return { text: "与上周持平", tone: "flat" };
  const better = c.higherBetter ? diff > 0 : diff < 0;
  const arrow = diff > 0 ? "↑" : "↓";
  return { text: `较上周 ${arrow}${Math.abs(diff).toFixed(1)}${c.unit ? " " + c.unit : ""}`, tone: better ? "good" : "bad" };
}

const compareHtml = comparisons.map((c) => {
  const latest = latestOf(c.field);
  const a7 = mean(c.field, 7);
  const a30 = mean(c.field, 30);
  const p7 = mean(c.field, 7, 7);
  const trend = trendOf(c, a7, p7);
  const fmt = c.fmt || fmtInt;
  const color = c.higherBetter ? "#30D158" : "#64D2FF";
  return `<article class="compare">
    <div class="compare-head">
      <div><div class="compare-label">${c.label}</div><div class="compare-status">${c.extra || (latest ? `${fmtDate(latest.date)} 更新` : "暂无数据")}</div></div>
      ${spark(c.field, color, c.higherBetter)}
    </div>
    <div class="triple">
      <div><span>最新</span><b>${fmt(latest?.value)}</b><small>${c.unit}</small></div>
      <div><span>近 7 天</span><b>${fmt(a7)}</b><small>${c.unit}</small></div>
      <div><span>近 30 天</span><b>${fmt(a30)}</b><small>${c.unit}</small></div>
    </div>
    <div class="trend ${trend.tone}">${trend.text}</div>
  </article>`;
}).join("");

const metric = ({ label, value, unit, sub, accent, wide = false }) => `<article class="metric${wide ? " wide" : ""}" style="--accent:${accent}">
  <div class="metric-head"><span>${label}</span><i></i></div>
  <div class="metric-value">${value}${unit ? `<small>${unit}</small>` : ""}</div>
  <div class="metric-sub">${sub}</div>
</article>`;

const stageBar = stage ? `<div class="stage-bar">
  <i class="deep" style="width:${clamp(stage.deepPct || 0, 0, 100)}%"></i>
  <i class="light" style="width:${clamp(stage.lightPct || 0, 0, 100)}%"></i>
  <i class="rem" style="width:${clamp(stage.remPct || 0, 0, 100)}%"></i>
  <i class="awake" style="width:${clamp(stage.awakePct || 0, 0, 100)}%"></i>
</div><div class="stage-legend"><span>深睡 ${fmtPct(stage.deepPct)}</span><span>浅睡 ${fmtPct(stage.lightPct)}</span><span>REM ${fmtPct(stage.remPct)}</span><span>清醒 ${fmtPct(stage.awakePct)}</span></div>` : `<div class="metric-sub">暂无睡眠阶段数据</div>`;

const metricsHtml = [
  metric({ label: "静息心率", value: fmtInt(health.rhr?.value), unit: "bpm", sub: `近 7 天 ${fmt1(mean("rhr", 7))} bpm`, accent: "#FF453A" }),
  metric({ label: "夜间睡眠心率", value: fmtInt(health.sleepHR?.value), unit: "bpm", sub: `近 7 天 ${fmt1(mean("sleepHR", 7))} bpm`, accent: "#BF5AF2" }),
  metric({ label: "夜间 HRV", value: fmtInt(health.hrv?.value), unit: "ms", sub: `${hrvStatusText(health.hrv?.hrvStatus)} · 基线 ${fmtInt(health.hrv?.hrvLow)}–${fmtInt(health.hrv?.hrvHigh)}`, accent: "#30D158" }),
  metric({ label: "身体电量", value: fmtInt(health.battery?.value), unit: "/100", sub: `夜间恢复 +${fmtInt(health.battery?.batterySleep)}`, accent: "#0A84FF" }),
  metric({ label: "呼吸频率", value: fmtInt(health.respiration?.value), unit: "次/分", sub: `近 7 天 ${fmt1(mean("respiration", 7))} 次/分`, accent: "#64D2FF" }),
  metric({ label: "压力值", value: fmtInt(health.stress?.value), unit: "/100", sub: stressText(health.stress?.value), accent: "#FF9F0A" }),
  metric({ label: "睡眠时长", value: fmtHours(health.sleepHours?.value), unit: "", sub: `近 7 天 ${fmtHours(mean("sleepHours", 7))}`, accent: "#BF5AF2" }),
  metric({ label: "睡眠评分", value: fmtInt(health.score?.value), unit: "/100", sub: `近 7 天 ${fmtInt(mean("score", 7))} 分`, accent: "#30D158" }),
  metric({ label: "睡眠阶段", value: stage ? `深睡 ${fmtPct(stage.deepPct)}` : "—", unit: "", sub: stageBar, accent: "#5B8DEF", wide: true }),
  metric({ label: "夜间血氧", value: fmtInt(health.spo2?.value), unit: "%", sub: `最低 ${fmtInt(health.spo2?.spo2Min)}%`, accent: "#64D2FF" }),
  metric({ label: "恢复时间", value: recoveryText, unit: "", sub: recoveryNote, accent: "#30D158" }),
  metric({ label: "训练负荷", value: fmtInt(load7), unit: "", sub: `近 7 天 · 近 28 天 ${fmtInt(load28)}`, accent: "#FF9F0A" }),
  metric({ label: "恢复状态", value: recoveryStatus.label, unit: "", sub: recoveryStatus.note, accent: recoveryStatus.tone === "good" ? "#30D158" : "#FF9F0A" }),
].join("");

const nav = (active) => `<nav class="nav">
  <a class="brand" href="index.html"><span class="brand-mark"></span><span>我的健康</span></a>
  <div class="tabs">
    <a href="index.html" class="${active === "health" ? "active" : ""}">健康</a>
    <a href="sport.html" class="${active === "sport" ? "active" : ""}">运动</a>
  </div>
</nav>`;

const updateStrip = `<div class="update-strip">
  <span class="pulse"></span>
  <span>健康数据 <b>${fmtDate(health.rhr?.date || latestDate)}</b></span>
  <span class="sep"></span>
  <span>运动数据 <b>${fmtDate(latestActDate)}</b></span>
  <span class="sep"></span>
  <span class="muted">报告生成 <b>${nowLabel()}</b></span>
</div>`;

const CSS = `
:root{
  --bg:#07080c;--panel:rgba(255,255,255,.055);--panel2:rgba(255,255,255,.035);
  --line:rgba(255,255,255,.10);--text:#F5F5F7;--text2:#C3C3CC;--text3:#8E8E9A;
  --blue:#0A84FF;--green:#30D158;--orange:#FF9F0A;--red:#FF453A;--purple:#BF5AF2;--teal:#64D2FF;
}
*{box-sizing:border-box;margin:0;padding:0}
html{-webkit-text-size-adjust:100%;-webkit-font-smoothing:antialiased}
body{font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display","PingFang SC","Microsoft YaHei",sans-serif;background:var(--bg);color:var(--text);min-height:100vh;line-height:1.55;overflow-x:hidden}
body::before{content:"";position:fixed;inset:-20%;z-index:0;pointer-events:none;background:
  radial-gradient(44% 36% at 12% 4%,rgba(48,209,88,.18),transparent 62%),
  radial-gradient(42% 34% at 92% 8%,rgba(10,132,255,.18),transparent 64%),
  radial-gradient(38% 32% at 84% 88%,rgba(191,90,242,.14),transparent 62%),
  radial-gradient(36% 30% at 4% 92%,rgba(100,210,255,.10),transparent 62%),#07080c}
.shell{position:relative;z-index:1;max-width:1080px;margin:0 auto;padding:22px 20px 40px}
.nav{display:flex;align-items:center;justify-content:space-between;margin-bottom:22px}
.brand{display:flex;align-items:center;gap:9px;color:var(--text);text-decoration:none;font-weight:700;letter-spacing:-.02em;font-size:15px}
.brand-mark{width:10px;height:10px;border-radius:50%;background:linear-gradient(135deg,var(--green),var(--teal));box-shadow:0 0 14px rgba(48,209,88,.6)}
.tabs{display:flex;gap:4px;padding:4px;background:rgba(255,255,255,.05);border:1px solid var(--line);border-radius:12px}
.tabs a{font-size:13px;color:var(--text2);text-decoration:none;padding:6px 16px;border-radius:8px;font-weight:600}
.tabs a.active{background:rgba(255,255,255,.12);color:var(--text);box-shadow:0 2px 8px rgba(0,0,0,.2)}
.update-strip{display:flex;align-items:center;flex-wrap:wrap;gap:9px;font-size:11.5px;color:var(--text3);margin-bottom:20px;letter-spacing:.01em}
.update-strip b{color:var(--text2);font-weight:600}
.update-strip .sep{width:3px;height:3px;border-radius:50%;background:var(--text3);opacity:.5}
.update-strip .muted b{font-weight:500;color:var(--text3)}
.pulse{width:6px;height:6px;border-radius:50%;background:var(--green);box-shadow:0 0 0 0 rgba(48,209,88,.45);animation:pulse 2.4s infinite}
@keyframes pulse{0%{box-shadow:0 0 0 0 rgba(48,209,88,.4)}70%{box-shadow:0 0 0 7px rgba(48,209,88,0)}100%{box-shadow:0 0 0 0 rgba(48,209,88,0)}}
.hero{display:flex;justify-content:space-between;gap:24px;align-items:flex-end;padding:26px 28px;border-radius:22px;background:
  linear-gradient(135deg,rgba(48,209,88,.15),rgba(10,132,255,.06) 52%,rgba(191,90,242,.10)),
  rgba(255,255,255,.045);border:1px solid var(--line);margin-bottom:14px;box-shadow:0 20px 60px -30px rgba(0,0,0,.8);position:relative;overflow:hidden}
.hero::after{content:"";position:absolute;right:-80px;top:-100px;width:280px;height:280px;border-radius:50%;background:radial-gradient(circle,rgba(48,209,88,.16),transparent 65%)}
.kicker{font-size:10px;letter-spacing:.16em;text-transform:uppercase;color:var(--text3);font-weight:650;margin-bottom:8px}
.hero h1{font-size:31px;font-weight:760;letter-spacing:-.04em;line-height:1.15}
.hero p{font-size:13px;color:var(--text2);margin-top:9px;max-width:440px;overflow-wrap:anywhere}
.hero-side{display:flex;gap:22px;flex-shrink:0;position:relative;z-index:1}
.hero-side div{text-align:right}
.hero-side span{display:block;font-size:10.5px;color:var(--text3);margin-bottom:2px}
.hero-side b{font-size:22px;font-weight:720;letter-spacing:-.03em;font-variant-numeric:tabular-nums}
.hero-side small{font-size:10px;color:var(--text3);font-weight:500;margin-left:2px}
.section-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin:26px 2px 12px}
.section-head h2{font-size:16px;font-weight:680;letter-spacing:-.02em}
.section-head span{font-size:11px;color:var(--text3)}
.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}
.grid>*,.compare-grid>*,.stat-grid>*,.link-grid>*{min-width:0}
.metric{position:relative;background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:14px 15px;overflow:hidden;min-width:0}
.metric::before{content:"";position:absolute;left:0;top:14px;bottom:14px;width:2px;border-radius:2px;background:var(--accent);opacity:.9}
.metric.wide{grid-column:span 2}
.metric-head{display:flex;justify-content:space-between;align-items:center;font-size:11.5px;color:var(--text3);font-weight:560}
.metric-head i{width:5px;height:5px;border-radius:50%;background:var(--accent);opacity:.7}
.metric-value{font-size:28px;font-weight:730;letter-spacing:-.04em;line-height:1.15;margin-top:4px;font-variant-numeric:tabular-nums}
.metric-value small{font-size:11px;color:var(--text3);font-weight:550;margin-left:3px;letter-spacing:0}
.metric-sub{font-size:10.5px;color:var(--text3);margin-top:3px;line-height:1.45;overflow-wrap:anywhere}
.stage-bar{display:flex;height:7px;border-radius:4px;overflow:hidden;background:rgba(255,255,255,.08);margin-top:8px}
.stage-bar i{height:100%;display:block}
.stage-bar .deep{background:#5B8DEF}.stage-bar .light{background:#64D2FF}.stage-bar .rem{background:#BF5AF2}.stage-bar .awake{background:rgba(255,255,255,.28)}
.stage-legend{display:flex;gap:10px;flex-wrap:wrap;font-size:9.5px;color:var(--text3);margin-top:5px}
.compare-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.compare{background:var(--panel2);border:1px solid var(--line);border-radius:16px;padding:15px 16px 13px}
.compare-head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px}
.compare-label{font-size:12px;font-weight:650}
.compare-status{font-size:10px;color:var(--text3);margin-top:2px}
.spark{width:104px;height:30px;flex-shrink:0;opacity:.9}
.triple{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:11px}
.triple div{background:rgba(255,255,255,.035);border-radius:10px;padding:7px 9px;min-width:0}
.triple span{display:block;font-size:9.5px;color:var(--text3)}
.triple b{font-size:17px;font-weight:700;letter-spacing:-.03em;font-variant-numeric:tabular-nums}
.triple small{font-size:9px;color:var(--text3);margin-left:2px}
.trend{font-size:10.5px;color:var(--text3);margin-top:9px}
.trend.good{color:var(--green)}.trend.bad{color:var(--orange)}.trend.flat{color:var(--text3)}
.link-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}
.link-card{display:block;text-decoration:none;color:var(--text);background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:16px;transition:.18s ease}
.link-card:hover{background:rgba(255,255,255,.085);border-color:rgba(255,255,255,.18);transform:translateY(-2px)}
.link-card b{display:block;font-size:13px;font-weight:650;margin-bottom:3px}
.link-card span{font-size:10.5px;color:var(--text3);line-height:1.45}
.foot{margin-top:30px;padding-top:16px;border-top:1px solid var(--line);font-size:10px;color:var(--text3);line-height:1.7}
.stat-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}
.stat{background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:16px}
.stat span{font-size:11px;color:var(--text3)}
.stat b{display:block;font-size:25px;font-weight:720;letter-spacing:-.04em;margin-top:3px}
.stat small{font-size:10px;color:var(--text3);font-weight:500;margin-left:2px}
.chart{background:var(--panel2);border:1px solid var(--line);border-radius:16px;padding:18px 18px 12px;margin-top:10px}
.bars{display:flex;align-items:flex-end;gap:10px;height:120px;margin-top:12px}
.bar-col{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;gap:5px;height:100%}
.bar{width:100%;max-width:44px;border-radius:6px 6px 3px 3px;background:linear-gradient(180deg,var(--blue),rgba(10,132,255,.25));min-height:2px}
.bar-label{font-size:9px;color:var(--text3)}
.activity-list{background:var(--panel2);border:1px solid var(--line);border-radius:16px;overflow:hidden;margin-top:10px}
.activity{display:grid;grid-template-columns:64px 1fr 74px 70px 62px;gap:10px;align-items:center;padding:12px 16px;border-bottom:1px solid rgba(255,255,255,.06);font-size:11.5px}
.activity:last-child{border-bottom:none}
.activity .date{color:var(--text3);font-variant-numeric:tabular-nums}
.activity .name{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.activity .metric-s{text-align:right;font-variant-numeric:tabular-nums}
.activity .metric-s span{display:block;font-size:9px;color:var(--text3)}
.activity .metric-s b{font-weight:600;font-size:11.5px}
.type-dot{width:6px;height:6px;border-radius:50%;display:inline-block;margin-right:6px;background:var(--green)}
@media (max-width:820px){
  .grid{grid-template-columns:repeat(2,1fr)}
  .compare-grid{grid-template-columns:1fr}
  .link-grid{grid-template-columns:repeat(2,1fr)}
  .stat-grid{grid-template-columns:repeat(2,1fr)}
  .metric.wide{grid-column:span 2}
}
@media (max-width:520px){
  .shell{padding:14px 12px 28px}
  .nav{margin-bottom:16px}
  .brand{font-size:13px}
  .tabs a{padding:5px 12px;font-size:12px}
  .hero{padding:20px 18px;display:block}
  .hero h1{font-size:27px}
  .hero p{font-size:12px}
  .hero-side{margin-top:18px;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));justify-content:space-between;gap:10px}
  .hero-side div{text-align:left;min-width:0}
  .hero-side b{font-size:19px}
  .hero-side b small{display:block;margin:1px 0 0}
  .grid{gap:8px}
  .metric{padding:12px 12px 11px;border-radius:14px}
  .metric-value{font-size:24px}
  .metric-sub{font-size:10px}
  .compare{padding:13px 14px}
  .spark{width:88px}
  .activity{grid-template-columns:52px 1fr 58px 55px;padding:11px 12px}
  .activity .metric-s:nth-child(4){display:none}
  .activity-list .activity:first-child{padding-top:13px}
  .section-head{margin-top:22px}
}
`;

const moreCards = [
  ["sleep.html", "睡眠详情", "睡眠阶段 · 血氧 · 一周趋势"],
  ["overall.html", "总体体检", "体能 · 负荷 · 四周训练建议"],
  ["sport.html", "运动模块", "训练记录 · 负荷 · 每周趋势"],
  ["activities.html", "活动明细", "全部活动与历史记录"],
];

const indexHtml = `<!DOCTYPE html>
<html lang="zh">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="theme-color" content="#07080c">
<title>我的健康 · 佳明数据</title>
<style>${CSS}</style>
</head>
<body>
<div class="shell">
${nav("health")}
${updateStrip}
<section class="hero">
  <div>
    <div class="kicker">RECOVERY SNAPSHOT</div>
    <h1>${recoveryStatus.label}</h1>
    <p>${recoveryStatus.note}。最近一晚睡眠 ${fmtHours(health.sleepHours?.value)}，睡眠评分 ${fmtInt(health.score?.value)}，夜间 HRV ${fmtInt(health.hrv?.value)} ms。</p>
  </div>
  <div class="hero-side">
    <div><span>HRV</span><b>${fmtInt(health.hrv?.value)}<small>ms</small></b></div>
    <div><span>静息心率</span><b>${fmtInt(health.rhr?.value)}<small>bpm</small></b></div>
    <div><span>身体电量</span><b>${fmtInt(health.battery?.value)}<small>/100</small></b></div>
  </div>
</section>

<div class="section-head"><h2>核心指标</h2><span>按你的关注项排列</span></div>
<div class="grid">${metricsHtml}</div>

<div class="section-head"><h2>最近一周 / 一个月对比</h2><span>最新值 · 7 天均值 · 30 天均值</span></div>
<div class="compare-grid">${compareHtml}</div>

<div class="section-head"><h2>更多详情</h2><span>需要时再进入</span></div>
<div class="link-grid">${moreCards.map(([href, title, desc]) => `<a class="link-card" href="${href}"><b>${title}</b><span>${desc}</span></a>`).join("")}</div>

<div class="foot">
  数据来源：Garmin Connect 个人授权数据。健康数据更新至 ${fmtDateFull(health.rhr?.date || latestDate)}，运动数据更新至 ${fmtDateFull(latestActDate)}，本页生成于 ${nowLabel()}。每日自动同步，页面不包含任何健康建议的医疗诊断。
</div>
</div>
</body>
</html>`;

// ---------- 运动模块 ----------
const activityType = (a) => {
  const t = a.activityType?.typeKey || "other";
  return ({ running: "跑步", trail_running: "越野跑", hiking: "徒步", walking: "步行", cycling: "骑行", swimming: "游泳", strength_training: "力量" })[t] || "运动";
};
const actName = (a) => a.activityName || activityType(a);
const actDate = (a) => a.startTimeLocal?.slice(0, 10) || "";
const durText = (sec) => {
  if (sec == null) return "—";
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
  return h ? `${h}:${pad(m)}` : `${m} 分`;
};
const paceText = (a) => {
  if (!a.distance || !a.duration) return "—";
  const sec = a.duration / (a.distance / 1000);
  return `${Math.floor(sec / 60)}'${pad(Math.round(sec % 60))}"`;
};

const weekStarts = [];
(() => {
  const d = new Date(today + "T00:00:00");
  const mondayOffset = (d.getDay() + 6) % 7;
  const thisMonday = addDays(today, -mondayOffset);
  for (let i = 7; i >= 0; i--) weekStarts.push(addDays(thisMonday, -i * 7));
})();
const weekStats = weekStarts.map((start) => {
  const end = addDays(start, 6);
  const list = sortedActs.filter((a) => actDate(a) >= start && actDate(a) <= end);
  return {
    start, end,
    sessions: list.length,
    km: list.reduce((s, a) => s + (a.distance || 0) / 1000, 0),
    load: loadOf(list),
  };
});
const maxWeekLoad = Math.max(1, ...weekStats.map((w) => w.load));
const weeklyBars = weekStats.map((w) => `<div class="bar-col">
  <div class="bar" style="height:${Math.max(2, Math.round((w.load / maxWeekLoad) * 100))}%"></div>
  <div class="bar-label">${fmtDate(w.start)}</div>
</div>`).join("");

const recentRows = sortedActs.slice(0, 10).map((a) => `<div class="activity">
  <div class="date">${fmtDate(actDate(a))}</div>
  <div class="name"><span class="type-dot"></span>${actName(a)}</div>
  <div class="metric-s"><span>距离</span><b>${a.distance ? (a.distance / 1000).toFixed(1) : "—"} km</b></div>
  <div class="metric-s"><span>配速</span><b>${paceText(a)}</b></div>
  <div class="metric-s"><span>心率</span><b>${fmtInt(a.averageHR)}</b></div>
</div>`).join("") || `<div class="activity"><div class="name">暂无运动记录</div></div>`;

const sportHtml = `<!DOCTYPE html>
<html lang="zh">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="theme-color" content="#07080c">
<title>运动 · 佳明数据</title>
<style>${CSS}</style>
</head>
<body>
<div class="shell">
${nav("sport")}
${updateStrip}
<section class="hero">
  <div>
    <div class="kicker">TRAINING</div>
    <h1>运动</h1>
    <p>训练记录与负荷独立呈现。本周 ${weekActs.length} 次运动，累计 ${weekKm.toFixed(1)} km；当前负荷比 ${acwr == null ? "—" : acwr.toFixed(2)}。</p>
  </div>
  <div class="hero-side">
    <div><span>本周</span><b>${weekActs.length}<small>次</small></b></div>
    <div><span>本周里程</span><b>${weekKm.toFixed(1)}<small>km</small></b></div>
    <div><span>恢复状态</span><b style="font-size:18px">${recoveryStatus.label}</b></div>
  </div>
</section>

<div class="section-head"><h2>训练概览</h2><span>近 7 天 / 28 天</span></div>
<div class="stat-grid">
  <div class="stat"><span>近 7 天训练负荷</span><b>${fmtInt(load7)}</b><small>load</small></div>
  <div class="stat"><span>近 28 天训练负荷</span><b>${fmtInt(load28)}</b><small>load</small></div>
  <div class="stat"><span>负荷比 ACWR</span><b>${acwr == null ? "—" : acwr.toFixed(2)}</b><small>${acwr == null ? "样本不足" : acwr < 0.8 ? "偏低" : acwr > 1.5 ? "偏高" : "理想"}</small></div>
  <div class="stat"><span>上次运动</span><b style="font-size:19px">${latestActDate ? fmtDate(latestActDate) : "—"}</b><small>${daysSinceAct == null ? "暂无记录" : daysSinceAct + " 天前"}</small></div>
</div>

<div class="chart">
  <div class="section-head" style="margin:0"><h2>每周训练负荷</h2><span>最近 8 周</span></div>
  <div class="bars">${weeklyBars}</div>
</div>

<div class="section-head"><h2>最近运动</h2><span>点击下方进入完整明细</span></div>
<div class="activity-list">${recentRows}</div>

<div class="section-head"><h2>运动详情</h2><span>按需查看</span></div>
<div class="link-grid">
  <a class="link-card" href="today.html"><b>今日活动</b><span>最近一次运动与轨迹</span></a>
  <a class="link-card" href="activities.html"><b>全部活动</b><span>历史运动记录</span></a>
  <a class="link-card" href="overall.html"><b>训练体检</b><span>负荷 · 效率 · 训练建议</span></a>
  <a class="link-card" href="index.html"><b>返回健康</b><span>恢复与睡眠指标</span></a>
</div>

<div class="foot">
  运动数据更新至 ${fmtDateFull(latestActDate)}，本页生成于 ${nowLabel()}。训练负荷来自 Garmin activityTrainingLoad；恢复时间基于上次运动时间判断。
</div>
</div>
</body>
</html>`;

fs.writeFileSync(path.join(OUT, "index.html"), indexHtml, "utf-8");
fs.writeFileSync(path.join(OUT, "sport.html"), sportHtml, "utf-8");
console.log("✅ 健康仪表盘 + 运动模块已生成");
console.log(`   健康数据更新至 ${latestDate} · 运动数据更新至 ${latestActDate || "—"}`);
