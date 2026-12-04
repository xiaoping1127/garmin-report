/**
 * 修复版：更新专业报告模板数据（保持完整结构）
 */

const fs = require('fs');
const path = require('path');

const GARMIN_DIR = __dirname;
const WORKSPACE = path.join(GARMIN_DIR, '..');
const DATA_DIR = path.join(GARMIN_DIR, 'data');
const REPORT_SITE = WORKSPACE; // 云端版：report-site 即部署根

console.log('📊 更新专业报告模板数据（修复版）...');

try {
    // 读取活动数据
    const acts = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'activities.json'), 'utf-8'));
    
    // 读取原始备份并提取完整 DATA 结构
    const backupHtml = fs.readFileSync(path.join(REPORT_SITE, 'overall-desktop-backup.html'), 'utf-8');
    const dataMatch = backupHtml.match(/const DATA = (\{[\s\S]*?\});/);
    
    if (!dataMatch) {
        throw new Error('无法找到原始 DATA 对象');
    }
    
    // 解析原始数据结构
    const originalDATA = JSON.parse(dataMatch[1]);
    
    // 计算新的统计数据
    const totalActivities = acts.length;
    const totalDistance = acts.reduce((sum, a) => sum + (a.distance || 0), 0) / 1000;
    const avgHR = Math.round(acts.reduce((sum, a) => sum + (a.averageHR || 0), 0) / totalActivities);

    // 最近12周数据
    const now = new Date();
    const twelveWeeksAgo = new Date(now - 12 * 7 * 24 * 60 * 60 * 1000);
    const recent12w = acts.filter(a => new Date(a.startTimeLocal) >= twelveWeeksAgo);

    const L = {
        sessions: recent12w.length,
        km: Math.round(recent12w.reduce((s, a) => s + (a.distance || 0), 0) / 1000 * 10) / 10,  // 保留1位小数
        hours: Math.round(recent12w.reduce((s, a) => s + (a.duration || 0), 0) / 3600 * 10) / 10,
        load: originalDATA.last12w.load || 0,
        avgHR: Math.round(recent12w.reduce((s, a) => s + (a.averageHR || 0), 0) / recent12w.length),  // 整数
        avgPaceSec: recent12w.reduce((s, a) => s + (a.duration / (a.distance / 1000)), 0) / recent12w.length,
        avgKmPerSession: Math.round(recent12w.reduce((s, a) => s + (a.distance || 0), 0) / 1000 / recent12w.length * 10) / 10
    };

    // 更新 recentRuns（公里数保留1位小数）
    const recentRuns = acts.slice(0, 15).map(a => ({
        date: a.startTimeLocal.slice(0, 10),
        km: Math.round(a.distance / 1000 * 10) / 10,  // 保留1位小数
        paceSec: a.duration / (a.distance / 1000),
        hr: a.averageHR
    }));
    
    // 更新 DATA 对象（保持完整结构，只更新必要字段）
    const updatedDATA = {
        ...originalDATA,  // 保持所有原始字段
        meta: {
            ...originalDATA.meta,
            generatedAt: new Date().toISOString(),
            today: new Date().toISOString().slice(0, 10)
        },
        counts: {
            ...originalDATA.counts,
            activities: totalActivities,
            lastAct: acts[0]?.startTimeLocal?.slice(0, 10) || originalDATA.counts.lastAct,
            runs: totalActivities
        },
        last12w: L,
        recentRuns: recentRuns,
        health: {
            ...originalDATA.health,
            recent: {
                ...originalDATA.health.recent,
                restHR: Math.round(originalDATA.health.recent.restHR),  // 静息心率取整
                stress: Math.round(originalDATA.health.recent.stress)   // 压力值也取整
            },
            prev: {
                ...originalDATA.health.prev,
                restHR: Math.round(originalDATA.health.prev.restHR),
                stress: Math.round(originalDATA.health.prev.stress)
            }
        }
    };
    
    console.log(`   📈 数据更新完成`);
    console.log(`      - 总活动: ${totalActivities} 次`);
    console.log(`      - 最近12周: ${L.sessions} 次, ${L.km.toFixed(1)} km`);
    
    // 替换 DATA 对象
    const newDataStr = `const DATA = ${JSON.stringify(updatedDATA)};`;
    let html = backupHtml.replace(/const DATA = \{[\s\S]*?\};/, newDataStr);
    
    // 保存更新后的文件
    fs.writeFileSync(path.join(REPORT_SITE, 'overall-desktop.html'), html);
    fs.writeFileSync(path.join(REPORT_SITE, 'overall-mobile.html'), html);
    
    console.log('   ✅ 电脑版已更新');
    console.log('   ✅ 手机版已更新');
    console.log('');
    console.log('✅ 专业报告更新完成（保持完整结构）！');
    
} catch (error) {
    console.error('❌ 更新失败:', error.message);
    console.error(error.stack);
    process.exit(1);
}
