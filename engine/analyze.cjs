/**
 * 统计分析：训练负荷、有氧效率、技术指标、睡眠与恢复
 */
const fs = require("fs");
const path = require("path");
const D = path.join(__dirname, "data");
const rd = (f) => JSON.parse(fs.readFileSync(path.join(D, f), "utf8"));

const acts = rd("activities.json");
const daily = rd("daily.json");
const sleepRaw = rd("sleep.json");
const hrvRaw = rd("hrv.json");
const extra = rd("extra.json");
const ids = rd("ids.json");

const TODAY = new Date().toISOString().slice(0, 10);
const dnum = (s) => new Date(s.slice(0, 10) + "T00:00:00Z").getTime() / 86400000;
const T = dnum(TODAY);
const daysAgo = (s) => T - dnum(s);
const r1 = (x) => (x === null || x === undefined || Number.isNaN(x) ? null : Math.round(x * 10) / 10);
const r2 = (x) => (x === null || x === undefined || Number.isNaN(x) ? null : Math.round(x * 100) / 100);
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const sum = (a) => a.reduce((x, y) => x + y, 0);

// ---------- 活动整理 ----------
const A = acts.map((a) => {
  const dist = a.distance || 0;
  const dur = a.movingDuration || a.duration || 0;
  return {
    id: a.activityId,
    date: a.startTimeLocal.slice(0, 10),
    type: a.activityType?.typeKey || "?",
    name: a.activityName,
    dur, dist,
    pace: dist > 0 ? dur / (dist / 1000) : null, // 秒/公里
    speed: dist > 0 ? dist / dur : null, // m/s
    hr: a.averageHR || null,
    maxHR: a.maxHR || null,
    cad: a.averageRunningCadenceInStepsPerMinute || null,
    stride: a.avgStrideLength || null,
    vo2: a.vO2MaxValue || null,
    teAe: a.aerobicTrainingEffect || null,
    teAn: a.anaerobicTrainingEffect || null,
    load: a.activityTrainingLoad || null,
    cal: a.calories || null,
    elev: a.elevationGain || null,
    z: [a.hrTimeInZone_1, a.hrTimeInZone_2, a.hrTimeInZone_3, a.hrTimeInZone_4, a.hrTimeInZone_5].map((x) => x || 0),
    gct: a.avgGroundContactTime || null,
    vertOsc: a.avgVerticalOscillation || null,
    vertRatio: a.avgVerticalRatio || null,
    daysAgo: daysAgo(a.startTimeLocal),
    weekKey: (() => { const d = new Date(a.startTimeLocal.slice(0, 10) + "T00:00:00Z"); const mon = new Date(d); mon.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return mon.toISOString().slice(0, 10); })(),
  };
}).sort((x, y) => (x.date < y.date ? 1 : -1));

// ---------- 周汇总 ----------
const weeks = {};
for (const a of A) {
  const w = (weeks[a.weekKey] = weeks[a.weekKey] || { week: a.weekKey, n: 0, km: 0, sec: 0, load: 0, hrSum: 0, hrN: 0, byType: {} });
  w.n++;
  w.km += a.dist / 1000;
  w.sec += a.dur;
  w.load += a.load || 0;
  if (a.hr) { w.hrSum += a.hr; w.hrN++; }
  const t = (w.byType[a.type] = w.byType[a.type] || { n: 0, km: 0 });
  t.n++; t.km += a.dist / 1000;
}
const weekList = Object.values(weeks).sort((a, b) => (a.week < b.week ? -1 : 1)).map((w) => ({
  week: w.week, n: w.n, km: r1(w.km), hours: r1(w.sec / 3600), load: Math.round(w.load), avgHR: r1(w.hrN ? w.hrSum / w.hrN : null),
}));

// 最近 12 周 / 前 12 周
const recent12 = weekList.filter((w) => daysAgo(w.week) <= 84);
const prev12 = weekList.filter((w) => daysAgo(w.week) > 84 && daysAgo(w.week) <= 168);
const actRecent12 = A.filter((a) => a.daysAgo <= 84);
const actPrev12 = A.filter((a) => a.daysAgo > 84 && a.daysAgo <= 168);

// ---------- 心率区间 ----------
const zoneTotals = [0, 0, 0, 0, 0];
for (const a of A.filter((x) => x.daysAgo <= 84)) a.z.forEach((v, i) => (zoneTotals[i] += v));
const zoneSum = sum(zoneTotals);
const zonePct = zoneTotals.map((v) => (zoneSum ? r1((v / zoneSum) * 100) : 0));

// ---------- 有氧效率：同一心率下配速 ----------
const runs = A.filter((a) => a.type === "running" && a.pace && a.hr);
const effRecent = runs.filter((a) => a.daysAgo <= 42);
const effPrev = runs.filter((a) => a.daysAgo > 42 && a.daysAgo <= 112);
const eff = (arr) => {
  if (!arr.length) return null;
  const speeds = arr.map((a) => a.speed);
  const hrs = arr.map((a) => a.hr);
  // 每公里配速 / 心率 = 效率指数 (m/s per bpm)
  const s = mean(speeds), h = mean(hrs);
  return {
    n: arr.length,
    speed: r2(s),
    pace: r1(1000 / s / 60 * 60 / 60 * 1000 / 1000 * (1000 / s)), // placeholder
    paceSec: Math.round(1000 / s),
    hr: r1(h),
    effIdx: r2((s / h) * 1000), // 越大越好
  };
};
const effA = eff(effRecent);
const effB = eff(effPrev);
if (effA) effA.paceStr = `${Math.floor(effA.paceSec / 60)}'${String(effA.paceSec % 60).padStart(2, "0")}"`;
if (effB) effB.paceStr = `${Math.floor(effB.paceSec / 60)}'${String(effB.paceSec % 60).padStart(2, "0")}"`;

// ---------- ACWR ----------
const load7 = sum(A.filter((a) => a.daysAgo <= 7).map((a) => a.load || 0));
const load28 = sum(A.filter((a) => a.daysAgo <= 28).map((a) => a.load || 0));
const acwr = load28 ? r2(load7 / (load28 / 4)) : null;

// ---------- VO2max ----------
const vo2s = A.filter((a) => a.vo2).map((a) => ({ date: a.date, v: a.vo2, daysAgo: a.daysAgo })).reverse();

// ---------- 跑步技术 ----------
const tech = (arr) => ({
  n: arr.length,
  cad: r1(mean(arr.map((a) => a.cad).filter(Boolean))),
  stride: r1(mean(arr.map((a) => a.stride).filter(Boolean))),
  gct: r1(mean(arr.map((a) => a.gct).filter(Boolean))),
  vertOsc: r1(mean(arr.map((a) => a.vertOsc).filter(Boolean))),
  vertRatio: r1(mean(arr.map((a) => a.vertRatio).filter(Boolean))),
});
const techRecent = tech(runs.filter((a) => a.daysAgo <= 42));
const techPrev = tech(runs.filter((a) => a.daysAgo > 42 && a.daysAgo <= 112));

// ---------- 每日健康 ----------
const dailyRows = Object.entries(daily)
  .map(([d, s]) => {
    // 兼容两种历史格式：JSON 字符串（collect.cjs）或对象（早期 fetch-api）
    let o; try { o = typeof s === "string" ? JSON.parse(s) : s; } catch { return null; }
    if (!o || (!o.totalSteps && !o.restingHeartRate && !o.bodyBatteryHighestValue)) return null;
    return {
      date: d,
      steps: o.totalSteps,
      restHR: o.restingHeartRate,
      stress: o.averageStressLevel,
      bbHigh: o.bodyBatteryHighestValue,
      bbLow: o.bodyBatteryLowestValue,
      bbWake: o.bodyBatteryAtWakeTime,
      sleepSec: o.sleepingSeconds,
      activeSec: o.activeSeconds,
      im: o.moderateIntensityMinutes,
      vi: o.vigorousIntensityMinutes,
      minHR: o.minHeartRate,
      maxHR: o.maxHeartRate,
      spo2: o.averageSpo2,
      floors: o.floorsAscended,
      cal: o.totalKilocalories,
      hiActive: o.highlyActiveSeconds,
    };
  })
  .filter(Boolean)
  .sort((a, b) => (a.date < b.date ? 1 : -1));

const pick = (rows, d0, d1) => rows.filter((r) => daysAgo(r.date) >= d0 && daysAgo(r.date) <= d1);

// ---------- 睡眠 ----------
const sleepRows = Object.entries(sleepRaw)
  .map(([d, s]) => {
    let o; try { o = typeof s === "string" ? JSON.parse(s) : s; } catch { return null; }
    const dto = o.dailySleepDTO;
    if (!dto || !dto.sleepTimeSeconds || dto.sleepTimeSeconds < 3600) return null;
    const score = dto.sleepScores?.overall?.value ?? null;
    return {
      date: dto.calendarDate || d,
      total: dto.sleepTimeSeconds,
      deep: dto.deepSleepSeconds || 0,
      light: dto.lightSleepSeconds || 0,
      rem: dto.remSleepSeconds || 0,
      awake: dto.awakeSleepSeconds || 0,
      score,
      qual: dto.sleepScores?.qualityKey || null,
      avgHR: dto.avgHeartRate || null,
      stress: dto.avgSleepStress ?? null,
      resp: dto.lowestRespirationValue || null,
      start: typeof dto.sleepStartTimestampLocal === "number" ? new Date(dto.sleepStartTimestampLocal).toISOString().slice(11, 16) : String(dto.sleepStartTimestampLocal || "").slice(11, 16),
      end: typeof dto.sleepEndTimestampLocal === "number" ? new Date(dto.sleepEndTimestampLocal).toISOString().slice(11, 16) : String(dto.sleepEndTimestampLocal || "").slice(11, 16),
    };
  })
  .filter(Boolean)
  .sort((a, b) => (a.date < b.date ? 1 : -1));

const sleepStat = (rows) => {
  if (!rows.length) return null;
  return {
    n: rows.length,
    totalH: r2(mean(rows.map((r) => r.total)) / 3600),
    deepH: r2(mean(rows.map((r) => r.deep)) / 3600),
    remH: r2(mean(rows.map((r) => r.rem)) / 3600),
    deepPct: r1(mean(rows.filter((r) => r.total).map((r) => (r.deep / r.total) * 100))),
    remPct: r1(mean(rows.filter((r) => r.total).map((r) => (r.rem / r.total) * 100))),
    score: r1(mean(rows.map((r) => r.score).filter((x) => x != null))),
    hr: r1(mean(rows.map((r) => r.avgHR).filter(Boolean))),
    shortNights: rows.filter((r) => r.total < 6.5 * 3600).length,
    startAvg: (()=>{const a=rows.map(r=>r.start).filter(x=>x&&x.length>=4).sort();return a[Math.floor(a.length/2)]||null;})(),
  };
};
const sleepRecent = sleepStat(sleepRows.filter((r) => daysAgo(r.date) <= 42));
const sleepPrev = sleepStat(sleepRows.filter((r) => daysAgo(r.date) > 42 && daysAgo(r.date) <= 112));

// ---------- HRV ----------
const hrvRows = Object.entries(hrvRaw)
  .map(([d, s]) => {
    let o; try { o = typeof s === "string" ? JSON.parse(s) : s; } catch { return null; }
    const h = o.hrvSummary;
    if (!h || h.lastNightAvg == null) return null;
    return { date: h.calendarDate || d, last: h.lastNightAvg, weekly: h.weeklyAvg, base: h.baseline?.balancedLow ?? null, status: h.status, high: h.lastNight5MinHigh };
  })
  .filter(Boolean)
  .sort((a, b) => (a.date < b.date ? 1 : -1));
const hrvRecent = hrvRows.filter((r) => daysAgo(r.date) <= 21);
const hrvPrev = hrvRows.filter((r) => daysAgo(r.date) > 21);

// ---------- 个人纪录 ----------
let prs = [];
try {
  const pr = JSON.parse(extra.prA.body);
  const arr = Array.isArray(pr) ? pr : pr.personalRecords || [];
  prs = arr.map((p) => ({
    type: p.activityType?.typeKey || p.activityTypeKey || "",
    dist: p.prTypeKey || p.typeKey || p.activityType?.typeKey,
    value: p.value,
    date: (p.prStartTimeLocal || p.actStartDateTimeInGMT || "").slice(0, 10),
  }));
} catch {}

// ---------- 输出 ----------
const out = {
  meta: { user: ids, generatedAt: new Date().toISOString(), today: TODAY },
  counts: {
    activities: A.length, firstAct: A[A.length - 1]?.date, lastAct: A[0]?.date,
    dailyDays: dailyRows.length, sleepNights: sleepRows.length, hrvDays: hrvRows.length,
    runs: A.filter((a) => a.type === "running").length,
  },
  last12w: {
    sessions: actRecent12.length, km: r1(sum(actRecent12.map((a) => a.dist)) / 1000), hours: r1(sum(actRecent12.map((a) => a.dur)) / 3600),
    load: Math.round(sum(actRecent12.map((a) => a.load || 0))), avgHR: r1(mean(actRecent12.map((a) => a.hr).filter(Boolean))),
    avgPaceSec: Math.round(mean(actRecent12.filter((a) => a.pace).map((a) => a.pace))),
    avgKmPerSession: r1(mean(actRecent12.map((a) => a.dist / 1000))),
  },
  prev12w: {
    sessions: actPrev12.length, km: r1(sum(actPrev12.map((a) => a.dist)) / 1000), hours: r1(sum(actPrev12.map((a) => a.dur)) / 3600),
    load: Math.round(sum(actPrev12.map((a) => a.load || 0))), avgHR: r1(mean(actPrev12.map((a) => a.hr).filter(Boolean))),
    avgPaceSec: Math.round(mean(actPrev12.filter((a) => a.pace).map((a) => a.pace))),
    avgKmPerSession: r1(mean(actPrev12.map((a) => a.dist / 1000))),
  },
  weeks: weekList.slice(-20),
  zones: { seconds: zoneTotals, pct: zonePct, totalH: r1(zoneSum / 3600) },
  efficiency: { recent: effA, prev: effB },
  load: { load7: Math.round(load7), load28: Math.round(load28), acuteChronic: acwr },
  vo2: { series: vo2s.slice(-40), latest: vo2s.length ? vo2s[vo2s.length - 1].v : null, min: vo2s.length ? Math.min(...vo2s.map((v) => v.v)) : null, max: vo2s.length ? Math.max(...vo2s.map((v) => v.v)) : null },
  tech: { recent: techRecent, prev: techPrev },
  health: {
    recent: (() => { const r = pick(dailyRows, 0, 42); return { n: r.length, steps: Math.round(mean(r.map((x) => x.steps).filter(Boolean))), restHR: r1(mean(r.map((x) => x.restHR).filter(Boolean))), stress: r1(mean(r.map((x) => x.stress).filter((x) => x != null))), bbLow: r1(mean(r.map((x) => x.bbLow).filter((x) => x != null))), bbHigh: r1(mean(r.map((x) => x.bbHigh).filter((x) => x != null))), spo2: r1(mean(r.map((x) => x.spo2).filter(Boolean))), im: r1(mean(r.map((x) => (x.im || 0) + (x.vi || 0)))), activeH: r1(mean(r.map((x) => x.activeSec).filter(Boolean)) / 3600) }; })(),
    prev: (() => { const r = pick(dailyRows, 43, 112); return { n: r.length, steps: Math.round(mean(r.map((x) => x.steps).filter(Boolean))), restHR: r1(mean(r.map((x) => x.restHR).filter(Boolean))), stress: r1(mean(r.map((x) => x.stress).filter((x) => x != null))), bbLow: r1(mean(r.map((x) => x.bbLow).filter((x) => x != null))), bbHigh: r1(mean(r.map((x) => x.bbHigh).filter((x) => x != null))), spo2: r1(mean(r.map((x) => x.spo2).filter(Boolean))), im: r1(mean(r.map((x) => (x.im || 0) + (x.vi || 0)))), activeH: r1(mean(r.map((x) => x.activeSec).filter(Boolean)) / 3600) }; })(),
    restHRseries: dailyRows.filter((r) => daysAgo(r.date) <= 60 && r.restHR).map((r) => ({ date: r.date, v: r.restHR })).reverse(),
  },
  sleep: { recent: sleepRecent, prev: sleepPrev, series: sleepRows.slice(0, 30).map((r) => ({ date: r.date, h: r2(r.total / 3600), score: r.score, deepPct: r1((r.deep / r.total) * 100) })) },
  hrv: { recent: { n: hrvRecent.length, avg: r1(mean(hrvRecent.map((r) => r.last))), high: hrvRecent[0]?.high ?? null }, prev: { n: hrvPrev.length, avg: r1(mean(hrvPrev.map((r) => r.last))) }, series: hrvRows.slice(0, 40).map((r) => ({ date: r.date, v: r.last, status: r.status })) },
  personalRecords: prs,
  raw: { topActivities: A.slice(0, 12).map((a) => ({ date: a.date, type: a.type, km: r1(a.dist / 1000), pace: a.pace ? Math.round(a.pace) : null, hr: a.hr, maxHR: a.maxHR, load: Math.round(a.load || 0), teAe: r1(a.teAe), teAn: r1(a.teAn), vo2: a.vo2, elev: a.elev })) },
};

fs.writeFileSync(path.join(D, "stats.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 1).slice(0, 9000));
