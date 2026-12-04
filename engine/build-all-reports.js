/**
 * 完整的训练数据分析和报告生成脚本
 * 用法: node build-all-reports.js
 *
 * 功能:
 * 1. 读取所有活动数据
 * 2. 生成活动列表数据 (activities-data.js)
 * 3. 生成今日活动报告 (today.html) - 专业版
 * 4. 更新总体分析报告 (overall-desktop.html, overall-mobile.html)
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const GARMIN_DIR = __dirname;
const WORKSPACE = path.join(GARMIN_DIR, '..');
const DATA_DIR = path.join(GARMIN_DIR, 'data');
const REPORT_SITE = WORKSPACE; // 云端版：report-site 即部署根

console.log('📊 开始生成所有报告...');

try {
    // ========== 1. 生成活动列表数据 ==========
    console.log('1️⃣ 生成活动列表数据...');

    // 读取旧数据和新数据
    const oldActivities = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'activities.json'), 'utf-8'));
    let recentActivities = [];
    try {
        recentActivities = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'activities-recent.json'), 'utf-8'));
    } catch (e) {
        console.log('   ⚠️  activities-recent.json 读取失败:', e.message);
    }
    // 防止空数据把历史报告冲掉
    if (!Array.isArray(recentActivities) || recentActivities.length === 0) {
        console.log('   ⚠️  无新活动数据，跳过本次构建（保留上一次报告）');
        process.exit(0);
    }

    // 合并数据：新数据优先，去重（按 activityId）
    const activityMap = new Map();
    
    // 先添加旧数据
    oldActivities.forEach(a => {
        activityMap.set(a.activityId, a);
    });
    
    // 再添加/更新新数据（新数据会覆盖旧数据）
    recentActivities.forEach(a => {
        activityMap.set(a.activityId, a);
    });
    
    // 转换为数组并按时间排序（最新的在前）
    const activitiesRaw = Array.from(activityMap.values()).sort((a, b) => {
        return new Date(b.startTimeLocal) - new Date(a.startTimeLocal);
    });

    // 更新 activities.json 文件（保存合并后的完整数据）
    fs.writeFileSync(path.join(DATA_DIR, 'activities.json'), JSON.stringify(activitiesRaw, null, 2));
    console.log(`   📊 合并数据: 旧 ${oldActivities.length} 条 + 新 ${recentActivities.length} 条 = ${activitiesRaw.length} 条`);

    function formatDuration(seconds) {
        const h = Math.floor(seconds / 3600);
        const m = Math.floor((seconds % 3600) / 60);
        const s = Math.floor(seconds % 60);
        if (h > 0) return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
        return `${m}:${s.toString().padStart(2, '0')}`;
    }

    function formatPace(durationSec, distanceM) {
        if (!distanceM || distanceM === 0) return '';
        const paceSecPerKm = durationSec / (distanceM / 1000);
        const min = Math.floor(paceSecPerKm / 60);
        const sec = Math.floor(paceSecPerKm % 60);
        return `${min}'${sec.toString().padStart(2, '0')}"`;
    }

    const activities = activitiesRaw.map(a => ({
        id: a.activityId,
        name: a.activityName,
        date: a.startTimeLocal,
        type: a.activityType?.typeKey || 'other',
        distance: (a.distance / 1000).toFixed(2),
        duration: formatDuration(a.duration),
        pace: formatPace(a.duration, a.distance),
        avgHR: a.averageHR,
        maxHR: a.maxHR,
        calories: a.calories
    }));

    const activitiesJs = `const allActivities = ${JSON.stringify(activities, null, 2)};`;
    fs.writeFileSync(path.join(REPORT_SITE, 'activities-data.js'), activitiesJs);
    console.log(`   ✅ 生成 ${activities.length} 条活动数据`);

    // ========== 2. 生成专业今日活动报告（电脑版 + 手机版 + 路由页，一次产出） ==========
    console.log('2️⃣ 生成专业今日活动报告（电脑版 + 手机版，数据同源）...');

    try {
        execSync(`"${process.execPath}" "${path.join(GARMIN_DIR, 'generate-today-report.js')}"`, {
            stdio: 'inherit'
        });
    } catch (e) {
        console.log('   ⚠️  今日报告生成失败');
    }

    // ========== 3. 更新专业总体报告 ==========
    console.log('3️⃣ 更新专业总体分析报告...');

    try {
        execSync(`"${process.execPath}" "${path.join(GARMIN_DIR, 'fix-update-template.js')}"`, {
            stdio: 'inherit'
        });
    } catch (e) {
        console.log('   ⚠️  总体报告更新失败');
    }

    // ========== 4. 生成睡眠分析报告 ==========
    console.log('4️⃣ 生成睡眠分析报告（电脑版 + 手机版，数据同源）...');

    try {
        execSync(`"${process.execPath}" "${path.join(GARMIN_DIR, 'generate-sleep-report.js')}"`, {
            stdio: 'inherit'
        });
    } catch (e) {
        console.log('   ⚠️  睡眠报告生成失败');
    }

    // ========== 5. 更新首页卡片日期角标 ==========
    console.log('5️⃣ 更新首页卡片日期角标...');

    try {
        const indexPath = path.join(REPORT_SITE, 'index.html');
        let indexHtml = fs.readFileSync(indexPath, 'utf-8');

        // 今日活动角标 = 最新活动日期（MM-DD）
        const latestActDate = (activitiesRaw[0]?.startTimeLocal || '').slice(5, 10);
        // 睡眠分析角标 = 最新睡眠日期（MM-DD）
        let latestSleepDate = '';
        try {
            const sleepData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'sleep.json'), 'utf-8'));
            const sleepDates = Object.keys(sleepData).sort();
            latestSleepDate = (sleepDates[sleepDates.length - 1] || '').slice(5, 10);
        } catch (e2) {
            console.log('   ⚠️  sleep.json 读取失败，睡眠角标保持不变:', e2.message);
        }

        let matched = 0;
        if (latestActDate) {
            const re = /(<div class="card-title">今日活动<\/div>\s*<div class="card-badge">)[^<]*(<\/div>)/;
            if (re.test(indexHtml)) {
                matched++;
                indexHtml = indexHtml.replace(re, `$1${latestActDate}$2`);
            }
        }
        if (latestSleepDate) {
            const re = /(<div class="card-title">睡眠分析<\/div>\s*<div class="card-badge">)[^<]*(<\/div>)/;
            if (re.test(indexHtml)) {
                matched++;
                indexHtml = indexHtml.replace(re, `$1${latestSleepDate}$2`);
            }
        }
        if (matched > 0) {
            fs.writeFileSync(indexPath, indexHtml, 'utf-8');
            console.log(`   ✅ 首页角标已更新: 今日活动 ${latestActDate} · 睡眠分析 ${latestSleepDate}`);
        } else {
            console.log('   ⚠️  首页角标未匹配到目标元素（可能结构已变），跳过');
        }
    } catch (e) {
        console.log('   ⚠️  首页角标更新失败:', e.message);
    }

    console.log('');
    console.log('✅ 所有报告生成完成！');
    console.log('📁 生成的文件:');
    console.log('   - activities-data.js (活动列表数据)');
    console.log('   - today-desktop.html (今日活动报告-电脑版)');
    console.log('   - today-mobile.html (今日活动报告-手机版)');
    console.log('   - today.html (设备自动路由)');
    console.log('   - overall-desktop.html (总体报告-电脑版)');
    console.log('   - overall-mobile.html (总体报告-手机版)');
    console.log('');
    console.log('💡 所有报告已自动更新！');

} catch (error) {
    console.error('❌ 生成报告失败:', error.message);
    console.error(error.stack);
    process.exit(1);
}
