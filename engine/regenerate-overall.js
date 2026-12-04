/**
 * 用最新 stats.json 全量重建总体体检报告（电脑版 + 手机版）。
 * 会把更新后的分析文本（模板源 overall-desktop-backup.html）+ 最新 DATA 一起产出，
 * 并回写 backup，保证模板源与成品一致。
 */
const fs = require('fs');
const path = require('path');

const GARMIN_DIR = __dirname;
const DATA_DIR = path.join(GARMIN_DIR, 'data');
const REPORT_SITE = path.join(GARMIN_DIR, '..'); // 云端版：report-site 即部署根

const stats = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'stats.json'), 'utf-8'));
const acts = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'activities.json'), 'utf-8'));

// 最近 15 次跑步（running / track_running），按时间倒序
const recentRuns = acts
    .filter((a) => ['running', 'track_running'].includes((a.activityType || {}).typeKey))
    .sort((x, y) => (x.startTimeLocal < y.startTimeLocal ? 1 : -1))
    .slice(0, 15)
    .map((a) => ({
        date: a.startTimeLocal.slice(0, 10),
        km: Math.round((a.distance / 1000) * 10) / 10,
        paceSec: a.duration / (a.distance / 1000),
        hr: a.averageHR,
    }));

// 全量 DATA = stats（含 zones/efficiency/load/vo2/tech/health/sleep/hrv） + recentRuns
const DATA = Object.assign({}, stats, { recentRuns });

const backupPath = path.join(REPORT_SITE, 'overall-desktop-backup.html');
let html = fs.readFileSync(backupPath, 'utf-8');

const dataRe = /const DATA = \{[\s\S]*?\};/;
if (!dataRe.test(html)) {
    console.error('❌ 未找到 const DATA 对象');
    process.exit(1);
}
const newDataStr = 'const DATA = ' + JSON.stringify(DATA) + ';';
html = html.replace(dataRe, newDataStr);

fs.writeFileSync(path.join(REPORT_SITE, 'overall-desktop.html'), html);
fs.writeFileSync(path.join(REPORT_SITE, 'overall-mobile.html'), html);
fs.writeFileSync(backupPath, html); // 模板源同步最新 DATA + 分析文本

console.log('✅ 总体体检报告已重建（电脑版 + 手机版 + 模板源同步）');
console.log('   数据区间:', DATA.counts.firstAct, '→', DATA.counts.lastAct);
console.log('   活动:', DATA.counts.activities, '次 / 跑步', DATA.counts.runs, '次');
console.log('   最近12周:', DATA.last12w.km, 'km,', DATA.last12w.sessions, '次, ACWR', DATA.load.acuteChronic);
console.log('   VO2max:', DATA.vo2.latest, '| 静息心率:', DATA.health.recent.restHR, '| 睡眠:', DATA.sleep.recent.totalH, 'h');
console.log('   recentRuns:', recentRuns.length, '条');
