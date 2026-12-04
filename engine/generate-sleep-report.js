/**
 * 生成睡眠分析报告（电脑版 + 手机版 + 设备路由）
 * 数据源: data/sleep.json（按日期组织，每天是嵌套 JSON 字符串）
 * 产出: report-site/sleep-desktop.html / sleep-mobile.html / sleep.html
 */
const fs = require('fs');
const path = require('path');

const GARMIN_DIR = __dirname;
const WORKSPACE = path.join(GARMIN_DIR, '..');
const DATA_DIR = path.join(GARMIN_DIR, 'data');
const REPORT_SITE = WORKSPACE; // 云端版：report-site 即部署根

// ===== 工具函数 =====
const pad = n => String(n).padStart(2, '0');
const minToHM = min => {
    const h = Math.floor(min / 60);
    const m = Math.round(min % 60);
    return h > 0 ? `${h} 小时 ${m} 分` : `${m} 分`;
};
const fmtHM = min => {
    const h = Math.floor(min / 60);
    const m = Math.round(min % 60);
    return `${h}:${pad(m)}`;
};
// Garmin 的 *TimestampLocal 字段值已是"用户本地时区的真实时刻"，
// 用 getUTCHours 直接读取，避免再叠加一次本地时区偏移（否则会多算 8 小时）
const fmtClock = ts => {
    const d = new Date(ts);
    return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
};
const pct = (a, b) => b > 0 ? Math.round((a / b) * 100) : 0;
const wk = d => ['日', '一', '二', '三', '四', '五', '六'][d.getDay()];

// 睡眠分数 qualifier → 中文 + 色类
function qText(q) {
    const map = {
        EXCELLENT: ['优秀', 'good'],
        GOOD: ['良好', 'good'],
        FAIR: ['一般', 'warn'],
        POOR: ['较差', 'down'],
        NONE: ['—', 'neutral']
    };
    return map[q] || [q || '—', 'neutral'];
}

try {
    console.log('📊 读取睡眠数据...');
    const raw = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'sleep.json'), 'utf-8'));
    const allKeys = Object.keys(raw).sort();

    // 补充数据源：睡眠详情本身不含静息心率 / 夜间 HRV / 身体电量，
    // 需要按日期关联 daily.json（每日汇总）与 hrv.json（HRV 汇总）
    const readJsonMap = (file) => {
        try { return JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), 'utf-8')); }
        catch (e) { return {}; }
    };
    const unwrap = (v) => {
        if (typeof v !== 'string') return v;
        try { return JSON.parse(v); } catch (e) { return null; }
    };
    const dailyRaw = readJsonMap('daily.json');
    const hrvRaw = readJsonMap('hrv.json');

    // 取有解析数据的最近 7 天
    const parsed = [];
    for (let i = allKeys.length - 1; i >= 0 && parsed.length < 7; i--) {
        const dateKey = allKeys[i];
        try {
            const v = JSON.parse(raw[dateKey]);
            if (v && v.dailySleepDTO && v.dailySleepDTO.sleepTimeSeconds > 0) {
                const day = unwrap(dailyRaw[dateKey]) || {};
                const hrv = unwrap(hrvRaw[dateKey]) || {};
                const summary = hrv.hrvSummary || {};
                // 用每日汇总 / HRV 汇总补齐睡眠页需要的恢复指标
                v.restingHeartRate = v.restingHeartRate ?? day.restingHeartRate ?? null;
                v.avgOvernightHrv = v.avgOvernightHrv ?? summary.lastNightAvg ?? null;
                v.hrvStatus = v.hrvStatus ?? summary.status ?? null;
                v.bodyBatteryChange = v.bodyBatteryChange ?? day.bodyBatteryDuringSleep ?? null;
                v.avgSkinTempDeviationF = v.avgSkinTempDeviationF ?? day.avgSkinTempDeviationF ?? null;
                parsed.push({ dateKey, v });
            }
        } catch (e) { /* 跳过脏数据 */ }
    }

    if (parsed.length === 0) {
        console.error('❌ 未找到有效睡眠数据');
        process.exit(1);
    }

    const latest = parsed[0];
    const s = latest.v.dailySleepDTO;
    const top = latest.v;
    const scores = s.sleepScores || {};
    const dateStr = s.calendarDate || latest.dateKey;
    const dObj = new Date(dateStr + 'T00:00:00');
    const weekday = '周' + wk(dObj);

    // ===== 最近一次睡眠：核心数据 =====
    const totalMin = Math.round((s.sleepTimeSeconds || 0) / 60);
    const deepMin = Math.round((s.deepSleepSeconds || 0) / 60);
    const lightMin = Math.round((s.lightSleepSeconds || 0) / 60);
    const remMin = Math.round((s.remSleepSeconds || 0) / 60);
    const awakeMin = Math.round((s.awakeSleepSeconds || 0) / 60);
    const overallScore = scores.overall?.value ?? null;
    const overallQual = scores.overall?.qualifierKey || 'NONE';
    const startTs = s.sleepStartTimestampLocal || s.sleepStartTimestampGMT;
    const endTs = s.sleepEndTimestampLocal || s.sleepEndTimestampGMT;

    console.log(`   最近一次: ${dateStr} ${weekday}`);
    console.log(`   总时长 ${minToHM(totalMin)} · 总分 ${overallScore}`);

    // ===== 睡眠分析（结构） =====
    const deepPct = pct(deepMin, totalMin);
    const lightPct = pct(lightMin, totalMin);
    const remPct = pct(remMin, totalMin);
    const awakePct = pct(awakeMin, totalMin);

    // ===== 一周分析 =====
    const week = parsed.slice().reverse(); // 时间正序（最旧 → 最新）
    const weekTotalMin = week.reduce((a, x) => a + Math.round((x.v.dailySleepDTO.sleepTimeSeconds || 0) / 60), 0);
    const weekAvgMin = Math.round(weekTotalMin / week.length);
    const weekAvgDeep = Math.round(week.reduce((a, x) => a + Math.round((x.v.dailySleepDTO.deepSleepSeconds || 0) / 60), 0) / week.length);
    const weekAvgRem = Math.round(week.reduce((a, x) => a + Math.round((x.v.dailySleepDTO.remSleepSeconds || 0) / 60), 0) / week.length);
    const weekScores = week.map(x => x.v.dailySleepDTO.sleepScores?.overall?.value).filter(v => v != null);
    const weekAvgScore = weekScores.length ? Math.round(weekScores.reduce((a, b) => a + b, 0) / weekScores.length) : null;
    const weekHRV = week.map(x => x.v.avgOvernightHrv).filter(v => v != null);
    const weekAvgHRV = weekHRV.length ? Math.round(weekHRV.reduce((a, b) => a + b, 0) / weekHRV.length) : null;

    const best = week.reduce((a, b) =>
        ((b.v.dailySleepDTO.sleepScores?.overall?.value || 0) > (a.v.dailySleepDTO.sleepScores?.overall?.value || 0) ? b : a), week[0]);
    const worst = week.reduce((a, b) =>
        ((b.v.dailySleepDTO.sleepScores?.overall?.value || 0) < (a.v.dailySleepDTO.sleepScores?.overall?.value || 0) ? b : a), week[0]);

    console.log(`   一周均分 ${weekAvgScore} · 均时 ${minToHM(weekAvgMin)} · 均深睡 ${weekAvgDeep} 分`);

    // ===== 睡眠建议（AI 分析文本） =====
    const feedbackMap = {
        POSITIVE_LONG_AND_DEEP: '睡眠时长充足且深睡比例理想',
        NEGATIVE_SHORT: '睡眠时长偏短',
        NEGATIVE_LIGHT: '深睡比例偏低',
        POSITIVE: '整体睡眠质量良好',
        NONE: '暂无特殊评价'
    };
    const fbText = feedbackMap[s.sleepScoreFeedback] || '睡眠表现平稳';
    const rhythmMap = {
        RHYTHM_POS_GOOD_SLEEP_EXCELLENT_TIMING: '作息节律稳定，入睡与起床时机很好',
        RHYTHM_POS: '作息节律较稳定',
        NONE: ''
    };
    const rhythmText = rhythmMap[s.sleepScorePersonalizedInsight] || '';

    const recs = [];
    if (totalMin < 420) {
        recs.push({ tag: 'warn', title: '延长睡眠时长', text: `最近一晚睡了 <strong>${minToHM(totalMin)}</strong>，略低于成人推荐的 7–9 小时。建议固定就寝时间，争取每晚 7 小时以上。` });
    } else {
        recs.push({ tag: 'good', title: '保持当前睡眠时长', text: `最近一晚睡了 <strong>${minToHM(totalMin)}</strong>，时长充足，继续保持规律的就寝节奏。` });
    }
    if (deepPct < 16) {
        recs.push({ tag: 'warn', title: '增加深睡比例', text: `深睡仅占 <strong>${deepPct}%</strong>，低于理想的 16–33%。睡前 1 小时减少屏幕使用与咖啡因摄入有助于提升深睡。` });
    } else {
        recs.push({ tag: 'good', title: '深睡表现优秀', text: `深睡占比 <strong>${deepPct}%</strong>，处于理想区间（16–33%），身体修复充分。` });
    }
    if (remPct < 21) {
        recs.push({ tag: 'warn', title: '关注 REM 睡眠', text: `REM 占比 <strong>${remPct}%</strong>，略低于理想的 21–31%。规律作息与适度有氧运动有助 REM 增加。` });
    } else {
        recs.push({ tag: 'good', title: 'REM 睡眠达标', text: `REM 占比 <strong>${remPct}%</strong>，达到理想区间（21–31%），利于记忆巩固与情绪调节。` });
    }
    if (awakeMin > 20) {
        recs.push({ tag: 'warn', title: '减少夜间清醒', text: `夜间清醒 <strong>${awakeMin} 分钟</strong>，偏多。建议保持卧室安静凉爽，避免睡前大量饮水。` });
    }
    if (weekHRV && weekHRV.length >= 2) {
        const trend = weekHRV[0] < weekHRV[weekHRV.length - 1] ? '上升' : (weekHRV[0] > weekHRV[weekHRV.length - 1] ? '下降' : '平稳');
        recs.push({
            tag: trend === '下降' ? 'warn' : 'info',
            title: `HRV 夜间趋势${trend}`,
            text: `一周夜间 HRV 均值 <strong>${weekAvgHRV} ms</strong>，趋势${trend}。${trend === '下降' ? '注意恢复，可适当降低训练强度。' : '恢复状态良好，可维持当前训练量。'}`
        });
    }
    if (s.sleepNeed && s.sleepNeed.actual < s.sleepNeed.baseline) {
        const gap = Math.round((s.sleepNeed.baseline - s.sleepNeed.actual));
        recs.push({ tag: 'warn', title: '补足睡眠缺口', text: `睡眠需求基线 <strong>${Math.round(s.sleepNeed.baseline / 60)} 小时</strong>，实际 <strong>${Math.round(s.sleepNeed.actual / 60)} 小时</strong>，缺口约 ${gap} 分钟。建议今晚提前就寝。` });
    }

    // ===== 共用样式（沿用今日报告视觉体系） =====
    const sharedCSS = `
:root{
  --blue:#0A84FF;--green:#30D158;--orange:#FF9F0A;--red:#FF453A;--purple:#BF5AF2;--teal:#64D2FF;
  --label:#F5F5F7;--label2:#C3C3CC;--label3:#9090A0;
  --glass:rgba(255,255,255,.065);--stroke:rgba(255,255,255,.115);--hair:rgba(255,255,255,.10);
  --shadow:0 1px 1px rgba(0,0,0,.18),0 18px 50px -18px rgba(0,0,0,.55);
}
*{box-sizing:border-box;margin:0;padding:0;-webkit-tap-highlight-color:transparent}
html{-webkit-text-size-adjust:100%}
body{
  color:var(--label);
  font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display","SF Pro Text","Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;
  line-height:1.7;letter-spacing:-.01em;background:#08090d;min-height:100vh;
  position:relative;overflow-x:hidden;-webkit-font-smoothing:antialiased;
}
body::before{content:"";position:fixed;inset:-20%;z-index:0;pointer-events:none;
  background:
    radial-gradient(46% 38% at 14% 6%,rgba(191,90,242,.30),transparent 62%),
    radial-gradient(40% 34% at 88% 12%,rgba(10,132,255,.18),transparent 64%),
    radial-gradient(44% 40% at 82% 78%,rgba(100,210,255,.16),transparent 62%),
    radial-gradient(40% 36% at 6% 76%,rgba(191,90,242,.14),transparent 62%),
    #08090d;}
.wrap{position:relative;z-index:1;margin:0 auto}
.glass{background:var(--glass);-webkit-backdrop-filter:blur(40px) saturate(180%);
  backdrop-filter:blur(40px) saturate(180%);border:1px solid var(--stroke);border-radius:20px;
  box-shadow:var(--shadow)}
.hero{position:relative;overflow:hidden}
.eyebrow{font-size:11px;font-weight:640;letter-spacing:.10em;text-transform:uppercase;color:var(--label3)}
.hero h1{font-weight:730;letter-spacing:-.028em;line-height:1.16;
  background:linear-gradient(135deg,#BF5AF2,#64D2FF);
  -webkit-background-clip:text;-webkit-text-fill-color:transparent}
.hero-sub{color:var(--label2)}
.hero-stats{display:flex;flex-wrap:wrap;gap:8px 0;margin-top:26px}
.hero-stats div{padding:0 22px;border-left:1px solid var(--hair)}
.hero-stats div:first-child{padding-left:0;border-left:none}
.hero-stats span{display:block;font-size:11.5px;color:var(--label3)}
.hero-stats b{display:block;font-size:22px;font-weight:700;margin-top:3px;font-variant-numeric:tabular-nums}
.hero-stats b small{font-size:12px;font-weight:550;color:var(--label3);margin-left:2px}
.sec{margin-top:44px}
.sec-head{display:flex;align-items:baseline;gap:10px}
.sec-idx{font-size:11px;font-weight:700;color:var(--label3);letter-spacing:.06em;
  font-variant-numeric:tabular-nums;padding-top:4px}
.sec h2{font-weight:700;letter-spacing:-.025em;line-height:1.3;font-size:21px}
.lead{color:var(--label2);font-size:14px;margin:6px 0 16px 4px}
.glass{padding:24px 28px}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:14px}
.grid4{display:grid;grid-template-columns:repeat(4,1fr);gap:14px}
.kpi{background:rgba(255,255,255,.045);border:1px solid rgba(255,255,255,.07);border-radius:14px;padding:18px 20px}
.kpi .lbl{color:var(--label3);font-weight:530;font-size:12px}
.kpi .val{font-weight:710;letter-spacing:-.035em;line-height:1.15;font-variant-numeric:tabular-nums;font-size:27px;margin-top:5px}
.kpi .val small{font-weight:550;color:var(--label3);letter-spacing:0;font-size:12px}
.kpi .delta{font-weight:560;color:var(--label3);font-size:12px;margin-top:5px}
.score-row{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}
.score-row .kpi{padding:13px 12px}
.score-row .lbl{font-size:11px}
.score-row .val{font-size:18px;margin-top:3px;letter-spacing:-.02em}
.score-row .val small{font-size:10px}
.score-row .delta{font-size:10.5px;margin-top:4px;line-height:1.45}
.delta.up{color:var(--green)}.delta.down{color:var(--red)}.delta.warn{color:var(--orange)}
.stage-row{display:flex;align-items:center;gap:10px;padding:5px 0}
.stage-name{color:var(--label2);white-space:nowrap;font-size:12.5px;min-width:78px}
.stage-track{flex:1;background:rgba(255,255,255,.10);border-radius:4px;overflow:hidden;height:8px}
.stage-fill{height:100%;border-radius:4px}
.stage-val{width:52px;font-size:12.5px;font-variant-numeric:tabular-nums;text-align:right;color:var(--label)}
.stage-time{width:60px;font-size:12px;color:var(--label3);font-variant-numeric:tabular-nums;text-align:right;white-space:nowrap}
.card-h{display:flex;justify-content:space-between;align-items:baseline;gap:12px;margin-bottom:14px}
.card-h h3{font-weight:650;letter-spacing:-.015em;font-size:14.5px}
.card-h .meta{color:var(--label3);font-weight:500;white-space:nowrap;font-size:11.5px}
/* 一周柱状图 */
.bars{display:flex;align-items:flex-end;gap:clamp(8px,2vw,18px);height:150px;padding:8px 0 0}
.bar-col{flex:1;display:flex;flex-direction:column;align-items:center;gap:6px;min-width:0}
.bar-stack{width:100%;max-width:46px;display:flex;flex-direction:column-reverse;justify-content:flex-start;
  border-radius:6px;overflow:hidden;background:rgba(255,255,255,.06);height:110px}
.bar-seg{width:100%}
.bar-day{font-size:11px;color:var(--label3);white-space:nowrap}
.bar-score{font-size:11.5px;font-weight:700;font-variant-numeric:tabular-nums;color:var(--label)}
.legend{display:flex;flex-wrap:wrap;gap:12px;margin-top:14px}
.legend span{display:inline-flex;align-items:center;gap:6px;font-size:11px;color:var(--label2)}
.legend i{width:9px;height:9px;border-radius:3px;display:inline-block}
.note-item{background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.06);border-radius:14px;padding:18px 20px}
.note-item h4{font-weight:650;font-size:14.5px;margin-bottom:6px}
.note-item p{color:var(--label2);font-size:13.5px}
.note-item strong{color:var(--label);font-weight:640}
.tag{display:inline-block;font-size:11px;font-weight:650;padding:2px 9px;border-radius:8px;margin-bottom:8px}
.t-good{background:rgba(48,209,88,.15);color:var(--green)}
.t-warn{background:rgba(255,159,10,.15);color:var(--orange)}
.t-info{background:rgba(10,132,255,.15);color:var(--blue)}
.divider{height:1px;background:var(--hair);margin:14px 0}
.badge{display:inline-block;font-weight:600;border-radius:8px;white-space:nowrap;padding:2px 10px;font-size:11.5px}
.b-up{background:rgba(48,209,88,.15);color:var(--green)}
.b-down{background:rgba(255,69,58,.15);color:var(--red)}
.b-neutral{background:rgba(144,144,160,.15);color:var(--label2)}
.b-warn{background:rgba(255,159,10,.15);color:var(--orange)}
.b-blue{background:rgba(10,132,255,.15);color:var(--blue)}
`;

    // ===== 内容 =====
    const barsHTML = week.map(x => {
        const ds = x.v.dailySleepDTO;
        const t = Math.round((ds.sleepTimeSeconds || 0) / 60);
        const dp = Math.round((ds.deepSleepSeconds || 0) / 60);
        const lp = Math.round((ds.lightSleepSeconds || 0) / 60);
        const rp = Math.round((ds.remSleepSeconds || 0) / 60);
        const ap = Math.round((ds.awakeSleepSeconds || 0) / 60);
        const score = ds.sleepScores?.overall?.value ?? null;
        const dObj2 = new Date(ds.calendarDate + 'T00:00:00');
        // 柱高按总时长相对 540 分钟（9h）比例，保证视觉可比
        const ratio = Math.min(1, t / 540);
        const hDeep = Math.max(2, Math.round(110 * ratio * (dp / t) * 100) / 100);
        const hLight = Math.max(2, Math.round(110 * ratio * (lp / t) * 100) / 100);
        const hRem = Math.max(2, Math.round(110 * ratio * (rp / t) * 100) / 100);
        const hAwake = Math.max(1, Math.round(110 * ratio * (ap / t) * 100) / 100);
        return `
        <div class="bar-col">
          <div class="bar-score">${score ?? '—'}</div>
          <div class="bar-stack" style="justify-content:flex-start">
            <div class="bar-seg" style="height:${hAwake}px;background:rgba(144,144,160,.55)" title="清醒 ${ap} 分"></div>
            <div class="bar-seg" style="height:${hDeep}px;background:var(--purple)" title="深睡 ${dp} 分"></div>
            <div class="bar-seg" style="height:${hLight}px;background:var(--blue)" title="浅睡 ${lp} 分"></div>
            <div class="bar-seg" style="height:${hRem}px;background:var(--teal)" title="REM ${rp} 分"></div>
          </div>
          <div class="bar-day">${wk(dObj2)} ${ds.calendarDate.slice(5)}</div>
        </div>`;
    }).join('');

    const stageRows = [
        ['深睡', deepMin, deepPct, 'var(--purple)'],
        ['浅睡', lightMin, lightPct, 'var(--blue)'],
        ['REM', remMin, remPct, 'var(--teal)'],
        ['清醒', awakeMin, awakePct, 'rgba(144,144,160,.7)']
    ].map(([name, min, p, color]) => `
        <div class="stage-row">
          <div class="stage-name">${name}</div>
          <div class="stage-track"><div class="stage-fill" style="width:${p}%;background:${color}"></div></div>
          <div class="stage-val">${p}%</div>
          <div class="stage-time">${min} 分</div>
        </div>`).join('');

    const recsHTML = recs.map(r => `
        <div class="note-item">
          <span class="tag t-${r.tag}">${r.tag === 'good' ? '✓ 表现良好' : r.tag === 'warn' ? '△ 需关注' : '○ 提示'}</span>
          <h4>${r.title}</h4>
          <p>${r.text}</p>
        </div>`).join('');

    const content = `
<div class="glass hero">
  <div class="eyebrow">SLEEP ANALYSIS</div>
  <h1>睡眠数据分析</h1>
  <div class="hero-sub">最近一次睡眠 · ${dateStr}（${weekday}） · ${fmtClock(startTs)} – ${fmtClock(endTs)}</div>
  <div class="hero-stats">
    <div><span>总睡眠</span><b>${fmtHM(totalMin)}<small></small></b></div>
    <div><span>睡眠得分</span><b>${overallScore ?? '—'}<small>/100</small></b></div>
    <div><span>深睡</span><b>${deepMin}<small> 分</small></b></div>
    <div><span>REM</span><b>${remMin}<small> 分</small></b></div>
    <div><span>静息心率</span><b>${top.restingHeartRate ?? '—'}<small> bpm</small></b></div>
    <div><span>夜间 HRV</span><b>${top.avgOvernightHrv ?? '—'}<small> ms</small></b></div>
  </div>
</div>

<div class="sec">
  <div class="sec-head"><div class="sec-idx">01</div><h2>核心数据</h2></div>
  <div class="lead">最近一次睡眠的关键指标一览。</div>
  <div class="glass">
    <div class="card-h"><h3>睡眠时段</h3><div class="meta">${fmtClock(startTs)} 入睡 · ${fmtClock(endTs)} 醒来</div></div>
    <div class="grid2 time-range">
      <div class="kpi"><div class="lbl">入睡时刻</div><div class="val">${fmtClock(startTs)}</div><div class="delta">本地时间</div></div>
      <div class="kpi"><div class="lbl">醒来时刻</div><div class="val">${fmtClock(endTs)}</div><div class="delta">本地时间</div></div>
    </div>
    <div class="divider"></div>
    <div class="grid4">
      <div class="kpi"><div class="lbl">睡眠时长</div><div class="val">${fmtHM(totalMin)}</div><div class="delta">${minToHM(totalMin)}</div></div>
      <div class="kpi"><div class="lbl">睡眠得分</div><div class="val">${overallScore ?? '—'}<small> /100</small></div><div class="delta ${overallScore >= 80 ? 'up' : overallScore >= 60 ? 'warn' : 'down'}">${qText(overallQual)[0]}</div></div>
      <div class="kpi"><div class="lbl">夜间清醒</div><div class="val">${awakeMin}<small> 分</small></div><div class="delta">清醒次数 ${s.awakeCount ?? '—'}</div></div>
      <div class="kpi"><div class="lbl">睡眠压力</div><div class="val">${top.avgSleepStress ?? s.avgSleepStress ?? '—'}<small></small></div><div class="delta">夜间平均压力</div></div>
      <div class="kpi"><div class="lbl">深睡时长</div><div class="val">${deepMin}<small> 分</small></div><div class="delta">占比 ${deepPct}%</div></div>
      <div class="kpi"><div class="lbl">REM 时长</div><div class="val">${remMin}<small> 分</small></div><div class="delta">占比 ${remPct}%</div></div>
      <div class="kpi"><div class="lbl">静息心率</div><div class="val">${top.restingHeartRate ?? '—'}<small> bpm</small></div><div class="delta">睡眠期间</div></div>
      <div class="kpi"><div class="lbl">血氧均值</div><div class="val">${s.averageSpO2Value ?? '—'}<small> %</small></div><div class="delta">最低 ${s.lowestSpO2Value ?? '—'}%</div></div>
    </div>
  </div>
</div>

<div class="sec">
  <div class="sec-head"><div class="sec-idx">02</div><h2>睡眠分析</h2></div>
  <div class="lead">睡眠结构与恢复指标解读。</div>
  <div class="glass">
    <div class="card-h"><h3>睡眠阶段结构</h3><div class="meta">总时长 ${minToHM(totalMin)}</div></div>
    ${stageRows}
    <div class="divider"></div>
    <div class="card-h"><h3>恢复指标</h3><div class="meta">身体恢复信号</div></div>
    <div class="grid4">
      <div class="kpi"><div class="lbl">夜间 HRV</div><div class="val">${top.avgOvernightHrv ?? '—'}<small> ms</small></div><div class="delta ${top.hrvStatus === 'BALANCED' ? 'up' : 'warn'}">${top.hrvStatus === 'BALANCED' ? '平衡' : top.hrvStatus === 'UNBALANCED' ? '失衡' : top.hrvStatus || '—'}</div></div>
      <div class="kpi"><div class="lbl">静息心率</div><div class="val">${top.restingHeartRate ?? '—'}<small> bpm</small></div><div class="delta">夜间最低</div></div>
      <div class="kpi"><div class="lbl">身体电量变化</div><div class="val">${top.bodyBatteryChange ?? '—'}<small></small></div><div class="delta ${(top.bodyBatteryChange || 0) >= 50 ? 'up' : 'warn'}">一晚恢复量</div></div>
      <div class="kpi"><div class="lbl">皮肤温度偏差</div><div class="val">${top.avgSkinTempDeviationF != null ? top.avgSkinTempDeviationF.toFixed(1) : '—'}<small> °F</small></div><div class="delta">相对个人基线</div></div>
    </div>
    <div class="divider"></div>
    <div class="card-h"><h3>睡眠评分分项</h3><div class="meta">Garmin 睡眠评分体系</div></div>
    <div class="score-row">
      <div class="kpi"><div class="lbl">总时长</div><div class="val">${qText(scores.totalDuration?.qualifierKey)[0]}</div><div class="delta">理想 ${minToHM((scores.totalDuration?.optimalStart || 0) / 60)}</div></div>
      <div class="kpi"><div class="lbl">睡眠压力</div><div class="val">${qText(scores.stress?.qualifierKey)[0]}</div><div class="delta">理想 ${scores.stress?.optimalStart ?? 0}–${scores.stress?.optimalEnd ?? 0}</div></div>
      <div class="kpi"><div class="lbl">深睡比例</div><div class="val">${qText(scores.deepPercentage?.qualifierKey)[0]}</div><div class="delta">实际 ${deepPct}% · 理想 ${scores.deepPercentage?.optimalStart ?? 16}–${scores.deepPercentage?.optimalEnd ?? 33}%</div></div>
      <div class="kpi"><div class="lbl">REM 比例</div><div class="val">${qText(scores.remPercentage?.qualifierKey)[0]}</div><div class="delta">实际 ${remPct}% · 理想 ${scores.remPercentage?.optimalStart ?? 21}–${scores.remPercentage?.optimalEnd ?? 31}%</div></div>
    </div>
  </div>
</div>

<div class="sec">
  <div class="sec-head"><div class="sec-idx">03</div><h2>一周睡眠总体分析</h2></div>
  <div class="lead">最近 ${week.length} 天睡眠趋势与对比。</div>
  <div class="glass">
    <div class="card-h"><h3>每晚睡眠结构</h3><div class="meta">柱高按总时长比例 · 顶部为睡眠得分</div></div>
    <div class="bars">${barsHTML}</div>
    <div class="legend">
      <span><i style="background:var(--purple)"></i>深睡</span>
      <span><i style="background:var(--blue)"></i>浅睡</span>
      <span><i style="background:var(--teal)"></i>REM</span>
      <span><i style="background:rgba(144,144,160,.7)"></i>清醒</span>
    </div>
    <div class="divider"></div>
    <div class="card-h"><h3>一周汇总</h3><div class="meta">${week[week.length - 1].v.dailySleepDTO.calendarDate.slice(5)} → ${latest.dateKey.slice(5)}</div></div>
    <div class="grid4">
      <div class="kpi"><div class="lbl">平均睡眠</div><div class="val">${fmtHM(weekAvgMin)}</div><div class="delta">${minToHM(weekAvgMin)}</div></div>
      <div class="kpi"><div class="lbl">平均得分</div><div class="val">${weekAvgScore ?? '—'}<small> /100</small></div><div class="delta ${weekAvgScore >= 80 ? 'up' : 'warn'}">一周均值</div></div>
      <div class="kpi"><div class="lbl">平均深睡</div><div class="val">${weekAvgDeep}<small> 分</small></div><div class="delta">一周均值</div></div>
      <div class="kpi"><div class="lbl">平均 REM</div><div class="val">${weekAvgRem}<small> 分</small></div><div class="delta">一周均值</div></div>
      <div class="kpi"><div class="lbl">最佳一晚</div><div class="val" style="font-size:19px">${best.v.dailySleepDTO.sleepScores?.overall?.value ?? '—'}<small> 分</small></div><div class="delta">${best.v.dailySleepDTO.calendarDate.slice(5)}</div></div>
      <div class="kpi"><div class="lbl">最差一晚</div><div class="val" style="font-size:19px">${worst.v.dailySleepDTO.sleepScores?.overall?.value ?? '—'}<small> 分</small></div><div class="delta">${worst.v.dailySleepDTO.calendarDate.slice(5)}</div></div>
      <div class="kpi"><div class="lbl">平均 HRV</div><div class="val">${weekAvgHRV ?? '—'}<small> ms</small></div><div class="delta">夜间均值</div></div>
      <div class="kpi"><div class="lbl">记录天数</div><div class="val">${week.length}<small> 天</small></div><div class="delta">有效睡眠记录</div></div>
    </div>
  </div>
</div>

<div class="sec">
  <div class="sec-head"><div class="sec-idx">04</div><h2>睡眠建议</h2></div>
  <div class="lead">${fbText}${rhythmText ? ' · ' + rhythmText : ''}。以下是针对你的个性化建议。</div>
  <div class="grid2">
    ${recsHTML}
  </div>
</div>
`;

    // ===== 端样式 =====
    const desktopCSS = `
body{padding:44px 22px 90px;font-size:15px}
.wrap{max-width:1080px}
.hero{padding:34px 36px 30px}
.hero h1{font-size:33px;margin-bottom:10px}
.hero-sub{font-size:14.5px;margin-top:10px}
`;

    const mobileCSS = `
body{padding:20px 14px 50px;font-size:14px}
.wrap{max-width:100%}
.hero{padding:24px 20px 22px}
.hero h1{font-size:25px;margin-bottom:8px}
.hero-sub{font-size:12.5px;margin-top:8px}
.hero-stats{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-top:18px}
.hero-stats div{padding:10px 8px;background:rgba(255,255,255,.04);border-radius:12px;border-left:none;text-align:center}
.hero-stats span{display:block;font-size:10px;color:var(--label3)}
.hero-stats b{display:block;font-size:16px;font-weight:700;margin-top:2px;font-variant-numeric:tabular-nums}
.hero-stats b small{font-size:9px;font-weight:550;color:var(--label3)}
.sec{margin-top:26px}
.sec-head{gap:8px}
.sec h2{font-size:17px}
.lead{font-size:12px;margin:4px 0 12px 2px}
.glass{padding:16px 16px;border-radius:18px}
.grid2{display:grid;grid-template-columns:1fr;gap:12px}
.grid4{display:grid;grid-template-columns:repeat(2,1fr);gap:10px}
.kpi{padding:13px 14px}
.kpi .lbl{font-size:10.5px}
.kpi .val{font-size:19px;margin-top:3px;letter-spacing:-.02em}
.kpi .val small{font-size:10px}
.kpi .delta{font-size:10px;margin-top:3px}
.grid2.time-range{display:flex;gap:0;background:rgba(255,255,255,.045);border:1px solid rgba(255,255,255,.07);border-radius:14px;overflow:hidden}
.grid2.time-range .kpi{flex:1 1 50%;background:transparent;border:none;border-radius:0;padding:14px 12px;text-align:center}
.grid2.time-range .kpi+.kpi{border-left:1px solid rgba(255,255,255,.07)}
.score-row{grid-template-columns:repeat(4,1fr);gap:6px}
.score-row .kpi{padding:9px 5px}
.score-row .lbl{font-size:9px}
.score-row .val{font-size:14px;margin-top:2px}
.score-row .val small{font-size:8px}
.score-row .delta{font-size:8px;margin-top:2px;line-height:1.35}
.stage-name{font-size:10.5px;min-width:54px}
.stage-track{height:6px}
.stage-val{width:42px;font-size:11px}
.stage-time{width:48px;font-size:10.5px}
.stage-row{padding:3px 0;gap:7px}
.card-h{margin-bottom:10px}
.card-h h3{font-size:13px}
.card-h .meta{font-size:10px}
.bars{height:118px;gap:6px}
.bar-stack{height:82px;max-width:32px}
.bar-day{font-size:9px}
.bar-score{font-size:10px}
.note-item{padding:16px 16px !important}
.note-item h4{font-size:13px}
.note-item p{font-size:12px}
.tag{font-size:10px;padding:2px 7px}
.badge{font-size:10px;padding:2px 6px}
.divider{margin:10px 0}
`;

    const desktopHTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>睡眠数据分析 · ${dateStr}</title>
<style>${sharedCSS}${desktopCSS}</style>
</head>
<body>

<div class="wrap">${content}</div>
</body>
</html>`;

    const mobileHTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
<title>睡眠数据分析 · ${dateStr}</title>
<style>${sharedCSS}${mobileCSS}</style>
</head>
<body>

<div class="wrap">${content}</div>
</body>
</html>`;

    const routerHTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>睡眠数据分析</title>
<style>body{margin:0;background:#08090d}</style>
</head>
<body>

<script>
(function(){
  var w = window.innerWidth || 0;
  var ua = navigator.userAgent || '';
  var isMobile = w <= 860 || /Android|iPhone|iPad|iPod|Mobile|MicroMessenger/i.test(ua);
  location.replace(isMobile ? 'sleep-mobile.html' : 'sleep-desktop.html');
})();
</script>
</body>
</html>`;

    fs.writeFileSync(path.join(REPORT_SITE, 'sleep-desktop.html'), desktopHTML, 'utf-8');
    fs.writeFileSync(path.join(REPORT_SITE, 'sleep-mobile.html'), mobileHTML, 'utf-8');
    fs.writeFileSync(path.join(REPORT_SITE, 'sleep.html'), routerHTML, 'utf-8');

    console.log('   ✅ sleep-desktop.html (电脑版)');
    console.log('   ✅ sleep-mobile.html  (手机版)');
    console.log('   ✅ sleep.html         (设备自动路由)');
    console.log('');
    console.log('✅ 睡眠报告生成完成（数据同源，布局分端）');

} catch (error) {
    console.error('❌ 生成失败:', error.message);
    console.error(error.stack);
    process.exit(1);
}
