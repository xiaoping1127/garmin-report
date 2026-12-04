/**
 * 生成今日跑步分析报告 - 电脑版 + 手机版（数据完全同步，仅布局不同）
 * 输出：today-desktop.html / today-mobile.html / today.html(路由)
 */

const fs = require('fs');
const path = require('path');

const GARMIN_DIR = __dirname;
const WORKSPACE = path.join(GARMIN_DIR, '..');
const DATA_DIR = path.join(GARMIN_DIR, 'data');
const REPORT_SITE = WORKSPACE; // 云端版：report-site 即部署根

console.log('🏃 生成今日跑步分析报告（双端同步）...');

try {
    const acts = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'activities.json'), 'utf-8'));
    const today = acts[0];
    const last = acts[1];
    if (!today) throw new Error('没有活动数据');

    // ===== 统一计算（两端共用同一份数字） =====
    const d0 = today.distance / 1000;
    const d1 = last ? last.distance / 1000 : 0;

    const pace0 = today.duration / d0;
    const pace1 = last ? last.duration / d1 : 0;

    const p0Min = Math.floor(pace0 / 60), p0Sec = Math.round(pace0 % 60);
    const p1Min = Math.floor(pace1 / 60), p1Sec = Math.round(pace1 % 60);
    const pace0Str = `${p0Min}'${String(p0Sec).padStart(2, '0')}"`;
    const pace1Str = `${p1Min}'${String(p1Sec).padStart(2, '0')}"`;

    const dur0Min = Math.floor(today.duration / 60);
    const dur0Sec = Math.round(today.duration % 60);
    const dur0Str = `${dur0Min}:${String(dur0Sec).padStart(2, '0')}`;

    const distChg = last ? ((d0 - d1) / d1 * 100) : 0;
    const paceChg = last ? ((pace1 - pace0) / pace1 * 100) : 0;
    const hrChg = last ? (today.averageHR - last.averageHR) : 0;
    const calChg = last ? ((today.calories - last.calories) / last.calories * 100) : 0;

    const cad0 = today.averageRunningCadenceInStepsPerMinute || 0;
    const cad1 = last ? (last.averageRunningCadenceInStepsPerMinute || 0) : 0;
    const cadChg = cad0 - cad1;

    const str0 = today.avgStrideLength || 0;
    const str1 = last ? (last.avgStrideLength || 0) : 0;
    const strChg = str0 - str1;

    const gct0 = today.avgGroundContactTime || 0;
    const vo0 = today.avgVerticalOscillation || 0;
    const vr0 = today.avgVerticalRatio || 0;

    const zSec = [
        today.hrTimeInZone_1 || 0, today.hrTimeInZone_2 || 0, today.hrTimeInZone_3 || 0,
        today.hrTimeInZone_4 || 0, today.hrTimeInZone_5 || 0
    ];
    const zTot = zSec.reduce((a, b) => a + b, 0) || 1;
    const zPct = zSec.map(v => (v / zTot * 100).toFixed(1));
    const zMin = zSec.map(v => Math.round(v / 60));

    const te = today.aerobicTrainingEffect || 0;
    const anae = today.anaerobicTrainingEffect || 0;
    const load = Math.round(today.activityTrainingLoad || 0);
    const lastLoad = Math.round(last ? (last.activityTrainingLoad || 0) : 0);
    const teLabel = today.trainingEffectLabel || 'TEMPO';

    const dateStr = today.startTimeLocal.slice(0, 10);
    const lastDateStr = last ? last.startTimeLocal.slice(0, 10) : '—';

    const recent4 = acts.slice(0, 4);
    const r4Hr = recent4.reduce((s, a) => s + a.averageHR, 0) / recent4.length;

    // ===== 负荷分析（急慢性负荷比 ACWR） =====
    const nowTs = new Date(today.startTimeGMT + 'Z').getTime();
    const withinDays = (a, n) => (nowTs - new Date(a.startTimeGMT + 'Z').getTime()) < n * 86400000;
    // 近 7 天 / 28 天累计训练负荷（含今日）
    const load7 = acts.filter(a => withinDays(a, 7)).reduce((s, a) => s + (a.activityTrainingLoad || 0), 0);
    const load28 = acts.filter(a => withinDays(a, 28)).reduce((s, a) => s + (a.activityTrainingLoad || 0), 0);
    const chronic7 = load28 / 4;                       // 慢性负荷 = 28 天均值
    const acute7 = load7;                              // 急性负荷 = 7 天累计
    const acwr = chronic7 > 0 ? acute7 / chronic7 : 0; // 急慢性负荷比
    // 近 8 次负荷走势（用于迷你柱状图）
    const loadTrend = acts.slice(0, 8).reverse();  // 旧 → 新
    const loadTrendVals = loadTrend.map(a => Math.round(a.activityTrainingLoad || 0));
    const loadTrendDates = loadTrend.map(a => a.startTimeLocal.slice(5, 10));
    const loadTrendMax = Math.max(...loadTrendVals, 1);
    // 负荷等级判定
    const loadLevel = load >= 150 ? '高' : (load >= 100 ? '中高' : (load >= 60 ? '中' : '低'));
    const loadLevelColor = load >= 150 ? 'var(--red)' : (load >= 100 ? 'var(--orange)' : (load >= 60 ? 'var(--blue)' : 'var(--green)'));
    // ACWR 判定
    let acwrDesc, acwrTag, acwrTagCls;
    if (acwr >= 1.5) { acwrDesc = '已越过 1.5 危险线，受伤风险明显升高，建议立即减量 30–50% 或休息，等慢性负荷追上再恢复。'; acwrTag = '危险'; acwrTagCls = 't-warn'; }
    else if (acwr >= 1.3) { acwrDesc = '急性负荷偏高，处于"甜蜜点"上沿，适合刺激提升但需留意恢复。'; acwrTag = '偏高'; acwrTagCls = 't-warn'; }
    else if (acwr >= 0.8) { acwrDesc = '急慢性负荷处于理想区间（0.8–1.3），训练刺激与恢复平衡，受伤风险低。'; acwrTag = '理想'; acwrTagCls = 't-good'; }
    else { acwrDesc = '急性负荷低于慢性负荷，当前处于减量/恢复期，适合调整状态。'; acwrTag = '减量期'; acwrTagCls = 't-info'; }

    const highPct = parseFloat(zPct[3]) + parseFloat(zPct[4]);
    const aerPct = parseFloat(zPct[1]) + parseFloat(zPct[2]);
    const intensityDesc = highPct > 50 ? '高强度' : (highPct > 30 ? '中高强度' : '中低强度');

    // 目标配速推算
    const goal1m = pace0 - 15;              // 1个月：快15秒
    const goal6m = pace0 - 35;              // 6个月：快35秒
    const halfGoalMin = Math.round((pace0 + 15) * 21.0975 / 60);

    const fmtPace = s => `${Math.floor(s / 60)}'${String(Math.round(s % 60)).padStart(2, '0')}"`;

    console.log(`   今日 ${dateStr}: ${d0.toFixed(2)}km ${pace0Str} ${today.averageHR}bpm`);
    console.log(`   上次 ${lastDateStr}: ${d1.toFixed(2)}km ${pace1Str} ${last ? last.averageHR : '-'}bpm`);

    // ===== 共用样式 =====
    const sharedCSS = `
:root{
  --blue:#0A84FF;--green:#30D158;--orange:#FF9F0A;--red:#FF453A;--purple:#BF5AF2;--teal:#64D2FF;
  --label:#F5F5F7;--label2:#C3C3CC;--label3:#9090A0;
  --glass:rgba(255,255,255,.065);--stroke:rgba(255,255,255,.115);--hair:rgba(255,255,255,.10);
  --shadow:0 1px 1px rgba(0,0,0,.18),0 18px 50px -18px rgba(0,0,0,.55);
}
*{box-sizing:border-box;margin:0;padding:0;-webkit-tap-highlight-color:transparent}
/* 内嵌街道底图（离线可见，不依赖运行时代理 / Key / WebGL） */
.track-map{position:relative}
.map-wrap{position:absolute;left:50%;top:50%;transform-origin:50% 50%;will-change:transform}
.tile-layer{position:absolute;inset:0}
.tile-img{position:absolute;display:block;width:256px;height:256px;user-select:none;-webkit-user-drag:none}
.tile-track{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
.tile-track .track-line{filter:drop-shadow(0 1px 3px rgba(0,0,0,.75))}
.map-credit,.map-scale,.map-north{position:absolute;z-index:3;pointer-events:none}
.map-credit{right:8px;bottom:6px;font-size:10px;line-height:1.4;color:#eef1f7;background:rgba(8,9,13,.66);padding:2px 6px;border-radius:6px}
.map-north{right:10px;top:8px;font-size:11px;font-weight:700;color:#f2f4f8;background:rgba(8,9,13,.58);padding:3px 8px;border-radius:8px}
.map-scale{left:10px;bottom:9px;font-size:10px;color:#eef1f7;background:rgba(8,9,13,.66);padding:3px 7px 4px;border-radius:6px}
.map-scale-bar{height:3px;background:#fff;border-left:2px solid #fff;border-right:2px solid #fff;margin-top:3px;box-shadow:0 1px 3px rgba(0,0,0,.6)}
html{-webkit-text-size-adjust:100%}
body{
  color:var(--label);
  font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display","SF Pro Text","Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;
  line-height:1.7;letter-spacing:-.01em;background:#08090d;min-height:100vh;
  position:relative;overflow-x:hidden;-webkit-font-smoothing:antialiased;
}
body::before{content:"";position:fixed;inset:-20%;z-index:0;pointer-events:none;
  background:
    radial-gradient(46% 38% at 14% 6%,rgba(10,132,255,.28),transparent 62%),
    radial-gradient(40% 34% at 88% 12%,rgba(255,159,10,.15),transparent 64%),
    radial-gradient(44% 40% at 82% 78%,rgba(191,90,242,.18),transparent 62%),
    radial-gradient(40% 36% at 6% 76%,rgba(48,209,88,.13),transparent 62%),
    #08090d;}
.wrap{position:relative;z-index:1;margin:0 auto}
.glass{background:var(--glass);-webkit-backdrop-filter:blur(40px) saturate(180%);
  backdrop-filter:blur(40px) saturate(180%);border:1px solid var(--stroke);border-radius:20px;
  box-shadow:var(--shadow)}
.hero{position:relative;overflow:hidden}
.eyebrow{font-size:11px;font-weight:640;letter-spacing:.10em;text-transform:uppercase;color:var(--label3)}
.hero h1{font-weight:730;letter-spacing:-.028em;line-height:1.16;
  background:linear-gradient(135deg,#0A84FF,#64D2FF);
  -webkit-background-clip:text;-webkit-text-fill-color:transparent}
.hero-sub{color:var(--label2)}
.sec-head{display:flex;align-items:baseline;gap:10px}
.sec-idx{font-size:11px;font-weight:700;color:var(--label3);letter-spacing:.06em;
  font-variant-numeric:tabular-nums;padding-top:4px}
.sec h2{font-weight:700;letter-spacing:-.025em;line-height:1.3}
.lead{color:var(--label2)}
.card-h{display:flex;justify-content:space-between;align-items:baseline;gap:12px;margin-bottom:14px}
.card-h h3{font-weight:650;letter-spacing:-.015em}
.card-h .meta{color:var(--label3);font-weight:500;white-space:nowrap}
.kpi .lbl{color:var(--label3);font-weight:530}
.kpi .val{font-weight:710;letter-spacing:-.035em;line-height:1.15;font-variant-numeric:tabular-nums}
.kpi .val small{font-weight:550;color:var(--label3);letter-spacing:0}
.kpi .delta{font-weight:560;color:var(--label3)}
.delta.up{color:var(--green)}.delta.down{color:var(--red)}.delta.warn{color:var(--orange)}
.zone-row{display:flex;align-items:center;gap:10px}
.zone-name{color:var(--label2);white-space:nowrap}
.zone-track{flex:1;background:rgba(255,255,255,.10);border-radius:4px;overflow:hidden}
.zone-fill{height:100%;border-radius:4px}
.zone-val{text-align:right;font-variant-numeric:tabular-nums;color:var(--label)}
.zone-time{color:var(--label3);font-variant-numeric:tabular-nums;white-space:nowrap;text-align:right}
.cmp-row{display:flex;align-items:center;justify-content:flex-start;gap:clamp(12px,3vw,32px);padding:10px 0;
  border-bottom:1px solid var(--hair)}
.cmp-row:last-child{border-bottom:none}
.cmp-name{color:var(--label2);flex:0 0 auto;min-width:64px}
/* 4 列等宽 grid，让"上次值 → 本次值 → badge"在每行都严格对齐 */
.cmp-vals{
  display:grid;
  /* 每列 1fr 平均分配整宽，列间自然拉开；数字右对齐保证视觉整齐 */
  grid-template-columns:1.4fr 0.5fr 1.4fr 1fr;
  column-gap:clamp(8px, 2.2vw, 32px);
  align-items:baseline;
  justify-items:end;
  font-variant-numeric:tabular-nums;
  flex:1 1 auto;
  width:100%;
}
.cmp-prev{color:var(--label3);text-align:right}
.cmp-arrow{color:var(--label3);text-align:center}
.cmp-cur{font-weight:700;color:var(--label);text-align:right}
.cmp-vals .badge{justify-self:end;text-align:center;padding:2px 10px;min-width:52px}
.badge{display:inline-block;font-weight:600;border-radius:8px;white-space:nowrap}
.b-up{background:rgba(48,209,88,.15);color:var(--green)}
.b-down{background:rgba(255,69,58,.15);color:var(--red)}
.b-neutral{background:rgba(144,144,160,.15);color:var(--label2)}
.b-warn{background:rgba(255,159,10,.15);color:var(--orange)}
.b-blue{background:rgba(10,132,255,.15);color:var(--blue)}
.tech-item{background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.06);border-radius:12px}
.tech-lbl{color:var(--label3)}
.tech-val{font-weight:700;font-variant-numeric:tabular-nums}
.tech-sub{color:var(--label3)}
.note-item{background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.06);border-radius:14px}
.note-item h4{font-weight:650}
.note-item p,.note-item li{color:var(--label2)}
.note-item strong{color:var(--label);font-weight:640}
.note-item ul{margin-left:1.15em}
.note-item li{margin-bottom:.35em}
.tag{display:inline-block;font-size:11px;font-weight:650;padding:2px 9px;border-radius:8px;margin-bottom:8px}
.t-good{background:rgba(48,209,88,.15);color:var(--green)}
.t-warn{background:rgba(255,159,10,.15);color:var(--orange)}
.t-info{background:rgba(10,132,255,.15);color:var(--blue)}
.divider{height:1px;background:var(--hair);margin:14px 0}
/* 负荷分析 */
.load-trend{display:flex;align-items:flex-end;gap:10px;height:120px;padding:4px 6px 0}
.load-bar{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;gap:6px;height:100%}
.load-bar .bar{width:100%;max-width:34px;border-radius:6px 6px 2px 2px;background:linear-gradient(180deg,#0A84FF,#64D2FF);transition:opacity .2s}
.load-bar .bar.hot{background:linear-gradient(180deg,#FF453A,#FF9F0A)}
.load-bar .bar.high{background:linear-gradient(180deg,#FF9F0A,#FFD60A)}
.load-bar .date{font-size:10px;color:var(--label3);white-space:nowrap}
.load-bar .lv{font-size:10px;color:var(--label2);font-variant-numeric:tabular-nums}
.load-gauge{display:flex;align-items:center;gap:16px}
.load-gauge .num{font-size:34px;font-weight:730;letter-spacing:-.03em;font-variant-numeric:tabular-nums;line-height:1}
.load-gauge .num small{font-size:14px;font-weight:550;color:var(--label3)}
.load-gauge .desc{color:var(--label2);font-size:13px}
.load-scale{height:10px;border-radius:5px;background:linear-gradient(90deg,#30D158 0%,#0A84FF 40%,#FF9F0A 70%,#FF453A 100%);position:relative;margin-top:10px}
.load-scale .mark{position:absolute;top:-5px;width:3px;height:20px;border-radius:2px;background:#fff;transform:translateX(-50%);box-shadow:0 0 6px rgba(255,255,255,.6)}
.load-scale .lbl{position:absolute;top:14px;font-size:10px;color:var(--label3);transform:translateX(-50%)}
`;

    // ===== 跑步轨迹数据（来自 latest-raw.json 的 geoPolylineDTO） =====
    let trackHTML = '';
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'latest-raw.json'), 'utf-8'));
      const detBody = raw.extra && raw.extra.details ? raw.extra.details.body : null;
      if (detBody) {
        const det = JSON.parse(detBody);
        const poly = det.geoPolylineDTO && det.geoPolylineDTO.polyline ? det.geoPolylineDTO.polyline : null;
        if (Array.isArray(poly) && poly.length > 1) {
          // 抽稀到 ~600 点（等间隔 + 保留首尾），避免单页嵌入过大
          const target = 600;
          const step = Math.max(1, Math.floor(poly.length / target));
          const pts = [];
          for (let i = 0; i < poly.length; i += step) pts.push([poly[i].lat, poly[i].lon]);
          const lastP = poly[poly.length - 1];
          if (pts[pts.length - 1][0] !== lastP.lat || pts[pts.length - 1][1] !== lastP.lon) pts.push([lastP.lat, lastP.lon]);
          // 地理边界
          let minLat = 90, maxLat = -90, minLon = 180, maxLon = -180;
          for (const [la, lo] of pts) { if (la < minLat) minLat = la; if (la > maxLat) maxLat = la; if (lo < minLon) minLon = lo; if (lo > maxLon) maxLon = lo; }
          const midLat = (minLat + maxLat) / 2;
          const kmPerLat = 111, kmPerLon = 111 * Math.cos(midLat * Math.PI / 180);
          const R = 6371000;
          const hav = (la1, lo1, la2, lo2) => {
            const dLat = (la2 - la1) * Math.PI / 180, dLon = (lo2 - lo1) * Math.PI / 180;
            const a = Math.sin(dLat / 2) ** 2 + Math.cos(la1 * Math.PI / 180) * Math.cos(la2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
            return 2 * R * Math.asin(Math.sqrt(a));
          };
          let gpsM = 0;
          for (let i = 1; i < pts.length; i++) gpsM += hav(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
          const straightM = hav(pts[0][0], pts[0][1], pts[pts.length - 1][0], pts[pts.length - 1][1]);
          // SVG 投影（按真实地理比例，避免拉伸变形）
          const PAD = 46;
          const latRange = Math.max(1e-6, maxLat - minLat), lonRange = Math.max(1e-6, maxLon - minLon);
          const wKm = lonRange * kmPerLon, hKm = latRange * kmPerLat;
          const VW = 1000;
          const VH = Math.round(Math.max(320, VW * (hKm / Math.max(wKm, 1e-6))));
          const proj = (la, lo) => [
            (lo - minLon) / lonRange * (VW - 2 * PAD) + PAD,
            (maxLat - la) / latRange * (VH - 2 * PAD) + PAD
          ];
          const svgPts = pts.map(([la, lo]) => proj(la, lo).map(n => n.toFixed(1)).join(',')).join(' ');
          const [sx, sy] = proj(pts[0][0], pts[0][1]);
          const [ex, ey] = proj(pts[pts.length - 1][0], pts[pts.length - 1][1]);
          const spanNS = hKm.toFixed(2), spanEW = wKm.toFixed(2);
          // 高德密钥：优先读独立配置文件（避免「一键抓取」重建报告时覆盖），缺失则留占位符
          let AMAP_KEY = '请到高德开放平台自行申请并替换此占位符';
          let AMAP_SECURITY = '请到高德开放平台自行申请并替换此占位符';
          let HAS_AMAP_KEY = false;
          try {
            const cfgPath = path.join(GARMIN_DIR, 'amap-config.json');
            if (fs.existsSync(cfgPath)) {
              const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf-8'));
              if (cfg && cfg.key && cfg.security) {
                AMAP_KEY = String(cfg.key);
                AMAP_SECURITY = String(cfg.security);
                HAS_AMAP_KEY = true;
              }
            }
          } catch (e) {}
          // 生成阶段下载并内嵌的街道底图（无网络/无瓦片时为 null，页面自动降级内置 SVG 轨迹图）
          let TILES_JSON = 'null';
          try {
            const tp = path.join(DATA_DIR, 'tiles.json');
            if (fs.existsSync(tp)) {
              const t = JSON.parse(fs.readFileSync(tp, 'utf-8'));
              if (t && Array.isArray(t.tiles) && t.tiles.length >= 4 && Array.isArray(t.path) && t.path.length > 1) {
                TILES_JSON = JSON.stringify(t);
              }
            }
          } catch (e) {}
          const MAP_LEAD = HAS_AMAP_KEY ? '高德在线地图'
            : (TILES_JSON !== 'null' ? '街道底图（已内嵌，离线可看）' : 'GPS 轨迹图');
          trackHTML = `
<section class="sec">
  <div class="sec-head"><div class="sec-idx">02</div><h2>跑步轨迹</h2></div>
  <p class="lead">本次训练的 GPS 路线 · ${MAP_LEAD}</p>
  <div class="glass track-card">
    <div class="card-h"><h3>路线总览</h3><div class="meta">${pts.length} 个轨迹点 · 抽稀自 ${poly.length} 点</div></div>
    <div class="track-body">
      <div id="track-map" class="track-map"></div>
      <div class="track-stats">
        <div><span>GPS 里程</span><b>${(gpsM / 1000).toFixed(2)}<small> km</small></b></div>
        <div><span>起→终直线</span><b>${(straightM / 1000).toFixed(2)}<small> km</small></b></div>
        <div><span>南北跨度</span><b>${spanNS}<small> km</small></b></div>
        <div><span>东西跨度</span><b>${spanEW}<small> km</small></b></div>
      </div>
    </div>
  </div>
  <script id="track-data" type="application/json">${JSON.stringify(pts)}</script>
  <script id="tile-data" type="application/json">${TILES_JSON}</script>
  <script>
  (function(){
    var HAS_AMAP_KEY = ${HAS_AMAP_KEY};
    var AMAP_KEY = '${AMAP_KEY}';
    var AMAP_SECURITY = '${AMAP_SECURITY}';
    var TMAP_PROXY = 'http://127.0.0.1:__WB_HTTP_PORT__/_TMapService/_wbt/__WB_TMAP_SECRET__';
    var container = document.getElementById('track-map');
    if(!container) return;
    var TILE_DATA = null;
    try { var tileNode=document.getElementById('tile-data'); if(tileNode) TILE_DATA=JSON.parse(tileNode.textContent); } catch(e){}
    var track = [];
    try { track = JSON.parse(document.getElementById('track-data').textContent); } catch(e){}
    if(!track.length){ container.innerHTML = '<div class="map-fallback">暂无轨迹数据</div>'; return; }
    function outOfChina(la, lo){ return !(lo>73.66 && lo<135.05 && la>3.86 && la<53.55); }
    function tLat(x,y){ var r=-100+2*x+3*y+0.2*y*y+0.1*x*y+0.2*Math.sqrt(Math.abs(x)); r+=(20*Math.sin(6*x*Math.PI)+20*Math.sin(2*x*Math.PI))*2/3; r+=(20*Math.sin(y*Math.PI)+40*Math.sin(y/3*Math.PI))*2/3; r+=(160*Math.sin(y/12*Math.PI)+320*Math.sin(y*Math.PI/30))*2/3; return r; }
    function tLon(x,y){ var r=300+x+2*y+0.1*x*x+0.1*x*y+0.1*Math.sqrt(Math.abs(x)); r+=(20*Math.sin(6*x*Math.PI)+20*Math.sin(2*x*Math.PI))*2/3; r+=(20*Math.sin(x*Math.PI)+40*Math.sin(x/3*Math.PI))*2/3; r+=(150*Math.sin(x/12*Math.PI)+300*Math.sin(x/30*Math.PI))*2/3; return r; }
    function wgs2gcj(la, lo){ if(outOfChina(la,lo)) return [la,lo]; var a=6378245.0,ee=0.00669342162296594323,pi=Math.PI; var dLat=tLat(lo-105,la-35), dLon=tLon(lo-105,la-35); var radLat=la/180*pi; var magic=Math.sin(radLat); magic=1-ee*magic*magic; var sq=Math.sqrt(magic); dLat=(dLat*180)/((a*(1-ee))/(magic*sq)*pi); dLon=(dLon*180)/(a/sq*Math.cos(radLat)*pi); return [la+dLat, lo+dLon]; }
    function svgFallback(){
      var minLa=90,maxLa=-90,minLo=180,maxLo=-180;
      track.forEach(function(p){ if(p[0]<minLa)minLa=p[0]; if(p[0]>maxLa)maxLa=p[0]; if(p[1]<minLo)minLo=p[1]; if(p[1]>maxLo)maxLo=p[1]; });
      var mid=(minLa+maxLa)/2, kmPerLat=111, kmPerLon=111*Math.cos(mid*Math.PI/180);
      var wKm=Math.max((maxLo-minLo)*kmPerLon,1e-6), hKm=Math.max((maxLa-minLa)*kmPerLat,1e-6);
      var cw=Math.max(1,container.clientWidth||734), ch=Math.max(1,container.clientHeight||298);
      // viewBox 与容器同比例，避免轨迹被等比缩成细线或裁切
      var VW=1000, VH=Math.max(200,Math.round(VW*ch/cw));
      var PAD=Math.round(Math.min(VW,VH)*0.10);
      var availW=VW-2*PAD, availH=VH-2*PAD;
      var sc=Math.min(availW/wKm, availH/hKm);
      var dw=wKm*sc, dh=hKm*sc, ox=(VW-dw)/2, oy=(VH-dh)/2;
      var loR=Math.max(1e-9,maxLo-minLo), laR=Math.max(1e-9,maxLa-minLa);
      var proj=function(a,b){ return [ox+(b-minLo)/loR*dw, oy+(maxLa-a)/laR*dh]; };
      var px=VW/cw;                       // viewBox 单位 -> CSS 像素
      var sw=Math.max(3,Math.round(3.4*px*10)/10);
      var fs=Math.max(13,Math.round(13*px));
      var dot=Math.max(6,Math.round(5.5*px));
      var ptsStr=track.map(function(p){ return proj(p[0],p[1]).map(function(n){return n.toFixed(1);}).join(','); }).join(' ');
      var s0=proj(track[0][0],track[0][1]), e0=proj(track[track.length-1][0],track[track.length-1][1]);
      var gap=Math.sqrt(Math.pow(s0[0]-e0[0],2)+Math.pow(s0[1]-e0[1],2));
      var overlap=gap<fs*2.4;            // 环线起终点几乎重合时把两字分开
      var sLabel='<text x="'+(s0[0]+(overlap?-fs*0.45:0)).toFixed(1)+'" y="'+(s0[1]-dot-fs*0.45).toFixed(1)+'" fill="#30D158" font-size="'+fs+'" font-weight="700" text-anchor="'+(overlap?'end':'middle')+'">起</text>';
      var eLabel='<text x="'+(e0[0]+(overlap?fs*0.45:0)).toFixed(1)+'" y="'+(e0[1]-dot-fs*0.45).toFixed(1)+'" fill="#FF453A" font-size="'+fs+'" font-weight="700" text-anchor="'+(overlap?'start':'middle')+'">终</text>';
      var grid='', step=VW/12;
      for(var gx=step;gx<VW;gx+=step) grid+='<line x1="'+gx.toFixed(1)+'" y1="0" x2="'+gx.toFixed(1)+'" y2="'+VH+'" stroke="rgba(255,255,255,.05)" stroke-width="1"/>';
      for(var gy=step;gy<VH;gy+=step) grid+='<line x1="0" y1="'+gy.toFixed(1)+'" x2="'+VW+'" y2="'+gy.toFixed(1)+'" stroke="rgba(255,255,255,.05)" stroke-width="1"/>';
      var barKm=wKm>4?2:(wKm>2?1:0.5);
      var barW=Math.min(availW*0.32, barKm/wKm*dw);
      var bx=PAD, by=VH-PAD*0.62;
      var bar='<g opacity=".8"><line x1="'+bx+'" y1="'+by+'" x2="'+(bx+barW).toFixed(1)+'" y2="'+by+'" stroke="#e6e8ee" stroke-width="'+Math.max(2,sw*0.55)+'"/><line x1="'+bx+'" y1="'+(by-5)+'" x2="'+bx+'" y2="'+(by+5)+'" stroke="#e6e8ee" stroke-width="2"/><line x1="'+(bx+barW).toFixed(1)+'" y1="'+(by-5)+'" x2="'+(bx+barW).toFixed(1)+'" y2="'+(by+5)+'" stroke="#e6e8ee" stroke-width="2"/><text x="'+bx+'" y="'+(by-10)+'" fill="#c9cedb" font-size="'+Math.round(fs*0.8)+'">'+barKm+' km</text></g>';
      var nx=VW-PAD, ny=PAD+fs*1.4;
      var compass='<g opacity=".85"><path d="M'+nx+' '+(ny-fs*1.5)+' L'+(nx-fs*0.45)+' '+(ny+fs*0.45)+' L'+nx+' '+(ny+fs*0.1)+' L'+(nx+fs*0.45)+' '+(ny+fs*0.45)+' Z" fill="#e6e8ee"/><text x="'+nx+'" y="'+(ny-fs*1.8)+'" fill="#c9cedb" font-size="'+Math.round(fs*0.8)+'" text-anchor="middle">N</text></g>';
      container.innerHTML='<svg viewBox="0 0 '+VW+' '+VH+'" preserveAspectRatio="xMidYMid meet" class="track-svg"><defs><linearGradient id="tg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0A84FF"/><stop offset="100%" stop-color="#BF5AF2"/></linearGradient></defs>'+grid+'<polyline points="'+ptsStr+'" fill="none" stroke="url(#tg)" stroke-width="'+sw+'" stroke-linejoin="round" stroke-linecap="round" class="track-line"/><circle cx="'+s0[0].toFixed(1)+'" cy="'+s0[1].toFixed(1)+'" r="'+dot+'" fill="#30D158" class="track-dot"/><circle cx="'+e0[0].toFixed(1)+'" cy="'+e0[1].toFixed(1)+'" r="'+dot+'" fill="#FF453A" class="track-dot"/>'+sLabel+eLabel+bar+compass+'</svg>';
    }
    // 内嵌街道底图：瓦片与轨迹使用同一套瓦片像素坐标，随容器自适应缩放/居中
    // 完全静态，无 Key、无网络、无 WebGL，双击离线打开或任意预览面板都能显示
    function renderTiles(){
      var T=TILE_DATA;
      container.innerHTML='';
      var wrap=document.createElement('div'); wrap.className='map-wrap';
      wrap.style.width=T.gridW+'px'; wrap.style.height=T.gridH+'px';
      var layer=document.createElement('div'); layer.className='tile-layer';
      for(var i=0;i<T.tiles.length;i++){
        if(!T.tiles[i]) continue;
        var im=document.createElement('img');
        im.className='tile-img'; im.src=T.tiles[i]; im.alt=''; im.draggable=false;
        im.style.left=((i%T.cols)*T.tile)+'px';
        im.style.top=(Math.floor(i/T.cols)*T.tile)+'px';
        layer.appendChild(im);
      }
      wrap.appendChild(layer);
      var NS='http://www.w3.org/2000/svg';
      var svg=document.createElementNS(NS,'svg');
      svg.setAttribute('class','tile-track');
      svg.setAttribute('viewBox','0 0 '+T.gridW+' '+T.gridH);
      svg.setAttribute('preserveAspectRatio','none');
      var ptsStr=T.path.map(function(p){ return p[0].toFixed(1)+','+p[1].toFixed(1); }).join(' ');
      var halo=document.createElementNS(NS,'polyline');
      halo.setAttribute('points',ptsStr); halo.setAttribute('fill','none');
      halo.setAttribute('stroke','#FFFFFF'); halo.setAttribute('stroke-opacity','.92');
      halo.setAttribute('stroke-linejoin','round'); halo.setAttribute('stroke-linecap','round');
      svg.appendChild(halo);
      var line=document.createElementNS(NS,'polyline');
      line.setAttribute('class','track-line'); line.setAttribute('points',ptsStr);
      line.setAttribute('fill','none'); line.setAttribute('stroke','#0A84FF');
      line.setAttribute('stroke-linejoin','round'); line.setAttribute('stroke-linecap','round');
      svg.appendChild(line);
      var p0=T.path[0], p1=T.path[T.path.length-1];
      function pin(p,color,txt){
        var c=document.createElementNS(NS,'circle');
        c.setAttribute('cx',p[0]); c.setAttribute('cy',p[1]); c.setAttribute('fill',color);
        c.setAttribute('stroke','#fff'); c.setAttribute('stroke-width','2');
        c.setAttribute('class','track-dot'); svg.appendChild(c);
        var t=document.createElementNS(NS,'text');
        t.setAttribute('x',p[0]); t.setAttribute('y',p[1]);
        t.setAttribute('fill',color); t.setAttribute('font-weight','700');
        t.setAttribute('text-anchor','middle'); t.setAttribute('paint-order','stroke');
        t.setAttribute('stroke','#fff'); t.setAttribute('stroke-width','2');
        t.textContent=txt; svg.appendChild(t);
        return {c:c,t:t};
      }
      var a=pin(p0,'#12A150','起'), b=pin(p1,'#E5342B','终');
      var gap=Math.sqrt(Math.pow(p0[0]-p1[0],2)+Math.pow(p0[1]-p1[1],2));
      wrap.appendChild(svg);
      container.appendChild(wrap);
      var north=document.createElement('div'); north.className='map-north'; north.textContent='▲ N'; container.appendChild(north);
      var scale=document.createElement('div'); scale.className='map-scale'; container.appendChild(scale);
      var credit=document.createElement('div'); credit.className='map-credit'; credit.textContent=T.attribution||'街道底图'; container.appendChild(credit);
      var dots=[a.c,b.c], texts=[a.t,b.t];
      function layout(){
        var cw=Math.max(1,container.clientWidth||734), ch=Math.max(1,container.clientHeight||298);
        var bb=T.bbox||[0,0,T.gridW,T.gridH];
        var bw=Math.max(1,bb[2]-bb[0]), bh=Math.max(1,bb[3]-bb[1]);
        var s=Math.min(cw/(bw*1.65), ch/(bh*1.65));
        s=Math.max(.3,Math.min(1.8,s));
        var dx=(T.gridW/2-(bb[0]+bb[2])/2)*s, dy=(T.gridH/2-(bb[1]+bb[3])/2)*s;
        wrap.style.transform='translate(-50%,-50%) translate('+dx.toFixed(1)+'px,'+dy.toFixed(1)+'px) scale('+s.toFixed(3)+')';
        var sw=Math.max(1.5,Math.min(12,3.2/s));
        var fs=Math.max(9,Math.min(40,14/s));
        var dot=Math.max(3,Math.min(20,6/s));
        halo.setAttribute('stroke-width',(sw+2.4).toFixed(1));
        line.setAttribute('stroke-width',sw.toFixed(1));
        for(var k=0;k<dots.length;k++){
          dots[k].setAttribute('r',dot.toFixed(1));
          texts[k].setAttribute('font-size',fs.toFixed(1));
          texts[k].setAttribute('dy',(-dot-fs*.5).toFixed(1));
        }
        if(gap<fs*2.4){
          texts[0].setAttribute('text-anchor','end'); texts[0].setAttribute('dx',(-fs*.4).toFixed(1));
          texts[1].setAttribute('text-anchor','start'); texts[1].setAttribute('dx',(fs*.4).toFixed(1));
        }
        var lat0=T.lat||30;
        var mPerPx=156543.03392*Math.cos(lat0*Math.PI/180)/Math.pow(2,T.zoom)/s;
        var choices=[100,200,500,1000,2000,5000], best=choices[0], bd=1e9;
        for(var q=0;q<choices.length;q++){ var dif=Math.abs(choices[q]/mPerPx-100); if(dif<bd){ bd=dif; best=choices[q]; } }
        var barW=Math.max(30,Math.min(180,best/mPerPx));
        var label=best>=1000?(best/1000)+' km':best+' m';
        scale.innerHTML=label+'<div class="map-scale-bar" style="width:'+barW.toFixed(0)+'px"></div>';
      }
      layout();
      window.addEventListener('resize',layout);
    }
    var settled=false, timer=null;
    function finish(){ if(!settled){ settled=true; if(timer) clearTimeout(timer); } }
    function fallback(msg){
      if(settled) return;
      settled=true; if(timer) clearTimeout(timer);
      svgFallback();
      var tip=document.createElement('div'); tip.className='map-hint';
      tip.textContent=msg;
      container.parentNode.insertBefore(tip, container.nextSibling);
    }
    // 内嵌街道底图优先：完全静态，不受在线 SDK / WebGL / 代理占位符影响
    if(!HAS_AMAP_KEY && TILE_DATA && TILE_DATA.tiles && TILE_DATA.tiles.length>=4 && TILE_DATA.path && TILE_DATA.path.length>1){
      try { renderTiles(); return; }
      catch(err){ container.innerHTML=''; console.error('[track-map] 内嵌底图渲染失败:',err); }
    }
    timer=setTimeout(function(){ fallback('当前为内置 GPS 轨迹图；生成报告时联网即可自动附上街道底图。'); }, 9000);

    if(HAS_AMAP_KEY){
      window._AMapSecurityConfig = { securityJsCode: AMAP_SECURITY };
      var as=document.createElement('script');
      as.src='https://webapi.amap.com/maps?v=2.0&key='+AMAP_KEY;
      as.onload=function(){
        try{
          if(typeof AMap==='undefined'){ fallback('当前为内置 GPS 轨迹图；在线街道底图暂未加载，轨迹与数据完整。'); return; }
          var map=new AMap.Map(container,{zoom:14,viewMode:'2D'});
          var path=track.map(function(p){ var g=wgs2gcj(p[0],p[1]); return new AMap.LngLat(g[1],g[0]); });
          var line=new AMap.Polyline({path:path,strokeColor:'#0A84FF',strokeWeight:6,strokeOpacity:0.9,showDir:true,lineJoin:'round',lineCap:'round'});
          map.add(line);
          var sm=new AMap.Marker({position:path[0],content:'<div class="map-pin start">起</div>',offset:new AMap.Pixel(-12,-12)});
          var em=new AMap.Marker({position:path[path.length-1],content:'<div class="map-pin end">终</div>',offset:new AMap.Pixel(-12,-12)});
          map.add(sm); map.add(em);
          map.setFitView([line],false,[24,24,24,24]);
          finish();
        }catch(err){ fallback('当前为内置 GPS 轨迹图；在线街道底图暂未加载，轨迹与数据完整。'); }
      };
      as.onerror=function(){ fallback('当前为内置 GPS 轨迹图；在线街道底图未加载，轨迹与数据完整。'); };
      document.head.appendChild(as);
      return;
    }

    if(TMAP_PROXY.indexOf('__WB_')>=0){
      fallback('当前为内置 GPS 轨迹图（真实地理比例，含比例尺与指北针）；生成报告时联网即可自动内嵌街道底图。');
      return;
    }
    window._TMapSecurityConfig = { serviceHost: TMAP_PROXY };
    var ts=document.createElement('script');
    ts.src='https://map.qq.com/api/gljs?v=1.exp';
    ts.onload=function(){
      function webglOK(){
        try{ var c=document.createElement('canvas'); return !!(window.WebGLRenderingContext && (c.getContext('webgl')||c.getContext('experimental-webgl'))); }catch(e){ return false; }
      }
      var attempts=0;
      function init(){
        attempts++;
        var map;
        try{
          if(typeof TMap==='undefined'||!TMap.Map) throw new Error('TMap SDK 未就绪');
          if(!webglOK()) throw new Error('当前环境不支持 WebGL');
          var minLa=90,maxLa=-90,minLo=180,maxLo=-180;
          track.forEach(function(p){ var g=wgs2gcj(p[0],p[1]); if(g[0]<minLa)minLa=g[0]; if(g[0]>maxLa)maxLa=g[0]; if(g[1]<minLo)minLo=g[1]; if(g[1]>maxLo)maxLo=g[1]; });
          var mid=(minLa+maxLa)/2;
          var span=Math.max((maxLo-minLo)*111*Math.cos(mid*Math.PI/180),(maxLa-minLa)*111,0.2);
          var zoom=Math.max(10,Math.min(17,Math.round(15.5-Math.log(span/0.6)/Math.LN2)));
          map=new TMap.Map(container,{center:new TMap.LatLng(mid,(minLo+maxLo)/2),zoom:zoom});
          var path=track.map(function(p){ var g=wgs2gcj(p[0],p[1]); return new TMap.LatLng(g[0],g[1]); });
          new TMap.MultiPolyline({map:map,styles:{track:new TMap.PolylineStyle({color:'#0A84FF',width:6,borderWidth:2,borderColor:'#FFFFFF',lineCap:'round'})},geometries:[{id:'track',styleId:'track',paths:path}]});
          // 环线起终点几乎重合时把「终」右移，避免两字叠在一起
          var d=Math.sqrt(Math.pow(path[0].lat-path[path.length-1].lat,2)+Math.pow(path[0].lng-path[path.length-1].lng,2));
          var endOff=d<0.00018?{x:18,y:-14}:{x:0,y:-14};
          try{
            new TMap.MultiLabel({map:map,styles:{start:new TMap.LabelStyle({color:'#30D158',size:16,offset:{x:0,y:-14},alignment:'center',verticalAlignment:'middle'}),end:new TMap.LabelStyle({color:'#FF453A',size:16,offset:endOff,alignment:'center',verticalAlignment:'middle'})},geometries:[{id:'start',styleId:'start',position:path[0],content:'起'},{id:'end',styleId:'end',position:path[path.length-1],content:'终'}]});
          }catch(le){ console.warn('[track-map] 起终点标注跳过:',le); }
        }catch(err){
          console.error('[track-map] 在线地图初始化失败(第'+attempts+'次):',err);
          if(attempts<2){ setTimeout(init,1200); return; }
          fallback('当前为内置 GPS 轨迹图；在线街道底图暂未加载，轨迹与数据完整。');
          return;
        }
        finish();
      }
      init();
    };
    ts.onerror=function(){ fallback('当前为内置 GPS 轨迹图；在线街道底图未加载，轨迹与数据完整。'); };
    document.head.appendChild(ts);
  })();
  </script>
</section>`;
        }
      }
    } catch (e) {
      console.log('   ⚠️ 轨迹生成跳过:', e.message);
    }

    // ===== 共用内容 =====
    const content = `
<div class="glass hero">
  <div class="eyebrow">DAILY RUN ANALYSIS</div>
  <h1>今日跑步数据分析</h1>
  <div class="hero-sub">${dateStr} · ${today.locationName || '成都市'} · ${teLabel}</div>
  <div class="hero-stats">
    <div><span>距离</span><b>${d0.toFixed(2)}<small>km</small></b></div>
    <div><span>用时</span><b>${dur0Str}</b></div>
    <div><span>配速</span><b>${pace0Str}<small>/km</small></b></div>
    <div><span>心率</span><b>${today.averageHR}<small>bpm</small></b></div>
    <div><span>消耗</span><b>${today.calories}<small>kcal</small></b></div>
    <div><span>负荷</span><b>${load}</b></div>
  </div>
</div>

<section class="sec">
  <div class="sec-head"><div class="sec-idx">01</div><h2>核心数据</h2></div>
  <p class="lead">本次训练的完整数据画像</p>
  <div class="grid4">
    <div class="glass kpi"><div class="lbl">距离</div><div class="val">${d0.toFixed(2)}<small> km</small></div><div class="delta ${distChg >= 0 ? 'up' : 'down'}">${distChg >= 0 ? '+' : ''}${distChg.toFixed(1)}% vs 上次</div></div>
    <div class="glass kpi"><div class="lbl">平均配速</div><div class="val">${pace0Str}<small>/km</small></div><div class="delta ${paceChg >= 0 ? 'up' : 'down'}">${paceChg >= 0 ? '快' : '慢'} ${Math.abs(pace0 - pace1).toFixed(0)} 秒/km</div></div>
    <div class="glass kpi"><div class="lbl">平均心率</div><div class="val">${today.averageHR}<small> bpm</small></div><div class="delta ${hrChg <= 0 ? 'up' : 'warn'}">${hrChg > 0 ? '+' : ''}${hrChg} bpm vs 上次</div></div>
    <div class="glass kpi"><div class="lbl">最大心率</div><div class="val">${today.maxHR}<small> bpm</small></div><div class="delta">本次峰值</div></div>
  </div>
  <div class="grid4" style="margin-top:12px">
    <div class="glass kpi"><div class="lbl">有氧训练效果</div><div class="val">${te.toFixed(1)}<small> / 5</small></div><div class="delta">${te >= 4 ? '显著提升' : te >= 3 ? '有效提升' : '维持'}</div></div>
    <div class="glass kpi"><div class="lbl">无氧训练效果</div><div class="val">${anae.toFixed(1)}<small> / 5</small></div><div class="delta">${anae >= 1 ? '有一定无氧刺激' : '以有氧为主'}</div></div>
    <div class="glass kpi"><div class="lbl">训练负荷</div><div class="val">${load}</div><div class="delta">${load >= 120 ? '较高' : load >= 80 ? '适中' : '较低'}</div></div>
    <div class="glass kpi"><div class="lbl">卡路里</div><div class="val">${today.calories}<small> kcal</small></div><div class="delta ${calChg >= 0 ? 'up' : 'down'}">${calChg >= 0 ? '+' : ''}${calChg.toFixed(1)}% vs 上次</div></div>
  </div>
</section>

${trackHTML}

<section class="sec">
  <div class="sec-head"><div class="sec-idx">03</div><h2>与上次训练对比</h2></div>
  <p class="lead">对比 ${lastDateStr} 的训练，判断进步与疲劳</p>
  <div class="glass">
    <div class="card-h"><h3>关键指标变化</h3><div class="meta">${lastDateStr} → ${dateStr}</div></div>
    <div class="cmp-row">
      <div class="cmp-name">距离</div>
      <div class="cmp-vals"><span class="cmp-prev">${d1.toFixed(2)} km</span><span class="cmp-arrow">→</span><span class="cmp-cur">${d0.toFixed(2)} km</span><span class="badge ${distChg >= 0 ? 'b-up' : 'b-down'}">${distChg >= 0 ? '+' : ''}${distChg.toFixed(1)}%</span></div>
    </div>
    <div class="cmp-row">
      <div class="cmp-name">平均配速</div>
      <div class="cmp-vals"><span class="cmp-prev">${pace1Str}</span><span class="cmp-arrow">→</span><span class="cmp-cur">${pace0Str}</span><span class="badge ${paceChg >= 0 ? 'b-up' : 'b-down'}">${paceChg >= 0 ? '快' : '慢'} ${Math.abs(pace0 - pace1).toFixed(0)}s</span></div>
    </div>
    <div class="cmp-row">
      <div class="cmp-name">平均心率</div>
      <div class="cmp-vals"><span class="cmp-prev">${last ? last.averageHR : '-'} bpm</span><span class="cmp-arrow">→</span><span class="cmp-cur">${today.averageHR} bpm</span><span class="badge ${hrChg <= 0 ? 'b-up' : 'b-warn'}">${hrChg > 0 ? '+' : ''}${hrChg}</span></div>
    </div>
    <div class="cmp-row">
      <div class="cmp-name">平均步频</div>
      <div class="cmp-vals"><span class="cmp-prev">${cad1.toFixed(0)} spm</span><span class="cmp-arrow">→</span><span class="cmp-cur">${cad0.toFixed(0)} spm</span><span class="badge ${cadChg >= 0 ? 'b-up' : 'b-neutral'}">${cadChg >= 0 ? '+' : ''}${cadChg.toFixed(1)}</span></div>
    </div>
    <div class="cmp-row">
      <div class="cmp-name">平均步幅</div>
      <div class="cmp-vals"><span class="cmp-prev">${str1.toFixed(2)} m</span><span class="cmp-arrow">→</span><span class="cmp-cur">${str0.toFixed(2)} m</span><span class="badge ${strChg >= 0 ? 'b-up' : 'b-down'}">${strChg >= 0 ? '+' : ''}${strChg.toFixed(2)} m</span></div>
    </div>
    <div class="cmp-row">
      <div class="cmp-name">训练负荷</div>
      <div class="cmp-vals"><span class="cmp-prev">${lastLoad}</span><span class="cmp-arrow">→</span><span class="cmp-cur">${load}</span><span class="badge b-blue">×${(load / Math.max(1, lastLoad)).toFixed(2)}</span></div>
    </div>
  </div>
</section>

<section class="sec">
  <div class="sec-head"><div class="sec-idx">04</div><h2>负荷分析</h2></div>
  <p class="lead">急慢性负荷比（ACWR）与近期负荷走势，判断受伤风险</p>
  <div class="grid2">
    <div class="glass" style="padding:20px 22px">
      <div class="card-h"><h3>急慢性负荷比 ACWR</h3><div class="meta"><span class="tag ${acwrTagCls}" style="margin:0">${acwrTag}</span></div></div>
      <div class="load-gauge">
        <div class="num" style="color:${acwr >= 1.3 ? 'var(--orange)' : (acwr >= 0.8 ? 'var(--green)' : 'var(--blue)')}">${acwr.toFixed(2)}</div>
        <div class="desc">急性负荷 <strong style="color:var(--label)">${acute7.toFixed(0)}</strong>（近 7 天累计）<br>慢性负荷 <strong style="color:var(--label)">${chronic7.toFixed(0)}</strong>（近 28 天均值）</div>
      </div>
      <div class="load-scale">
        <span class="lbl" style="left:0%">0</span>
        <span class="lbl" style="left:25%">0.8</span>
        <span class="lbl" style="left:42%">1.0</span>
        <span class="lbl" style="left:55%">1.3</span>
        <span class="lbl" style="left:100%">2.0+</span>
        <span class="mark" style="left:${Math.min(100, Math.max(0, acwr / 2 * 100))}%"></span>
      </div>
      <p style="color:var(--label2);font-size:13px;margin-top:22px">${acwrDesc}</p>
    </div>
    <div class="glass" style="padding:20px 22px">
      <div class="card-h"><h3>近 8 次负荷走势</h3><div class="meta">单次 EPOC 负荷</div></div>
      <div class="load-trend">
        ${loadTrendVals.map((v, i) => {
          const h = Math.max(8, Math.round(v / loadTrendMax * 100));
          const cls = v >= 150 ? 'hot' : (v >= 120 ? 'high' : '');
          return `<div class="load-bar"><span class="lv">${v}</span><div class="bar ${cls}" style="height:${h}%"></div><span class="date">${loadTrendDates[i]}</span></div>`;
        }).join('')}
      </div>
      <p style="color:var(--label3);font-size:11px;margin-top:8px">本次负荷 <strong style="color:var(--label)">${load}</strong> · 等级「${loadLevel}」<span style="color:${loadLevelColor}">●</span></p>
    </div>
  </div>
</section>

<section class="sec">
  <div class="sec-head"><div class="sec-idx">05</div><h2>心率区间分布</h2></div>
  <p class="lead">各强度区间停留时间，判断训练刺激类型</p>
  <div class="glass">
    <div class="card-h"><h3>区间占比</h3><div class="meta">总计 ${Math.round(zTot / 60)} 分钟</div></div>
    <div class="zone-list">
      ${['Z1 恢复', 'Z2 有氧', 'Z3 节奏', 'Z4 阈值', 'Z5 无氧'].map((n, i) => `
      <div class="zone-row">
        <div class="zone-name" style="width:64px">${n}</div>
        <div class="zone-track"><div class="zone-fill" style="width:${zPct[i]}%;background:${['#30D158', '#0A84FF', '#FF9F0A', '#FF453A', '#BF5AF2'][i]}"></div></div>
        <div class="zone-val" style="width:52px">${zPct[i]}%</div>
        <div class="zone-time" style="width:56px">${zMin[i]}′</div>
      </div>`).join('')}
    </div>
    <div class="divider"></div>
    <p style="color:var(--label2);font-size:13px">
      本次训练属于 <strong style="color:var(--label)">${intensityDesc}</strong>，
      Z4+Z5 高强度占比 <strong style="color:var(--label)">${highPct.toFixed(1)}%</strong>，
      Z2+Z3 有氧区间占比 <strong style="color:var(--label)">${aerPct.toFixed(1)}%</strong>。
      ${highPct > 45 ? '高强度占比偏高，说明这次是在做质量课（节奏/阈值跑），不宜连续安排。' :
        highPct > 25 ? '强度结构均衡，既有有氧容量也有质量刺激，是典型的高质量训练课。' :
          '以有氧为主，适合作为基础量的积累，恢复压力较小。'}
    </p>
  </div>
</section>

<section class="sec">
  <div class="sec-head"><div class="sec-idx">06</div><h2>跑步技术</h2></div>
  <p class="lead">步态与效率指标，判断跑步经济性</p>
  <div class="grid4">
    <div class="glass tech-item" style="padding:16px 18px"><div class="tech-lbl">平均步频</div><div class="tech-val" style="font-size:22px">${cad0.toFixed(0)} <small style="font-size:12px;color:var(--label3)">spm</small></div><div class="tech-sub" style="font-size:11px">${cad0 >= 176 ? '接近理想 180' : '偏低，可缩短触地'}</div></div>
    <div class="glass tech-item" style="padding:16px 18px"><div class="tech-lbl">平均步幅</div><div class="tech-val" style="font-size:22px">${str0.toFixed(2)} <small style="font-size:12px;color:var(--label3)">m</small></div><div class="tech-sub" style="font-size:11px">${strChg >= 0 ? '较上次增大' : '较上次减小'}</div></div>
    <div class="glass tech-item" style="padding:16px 18px"><div class="tech-lbl">触地时间</div><div class="tech-val" style="font-size:22px">${gct0.toFixed(0)} <small style="font-size:12px;color:var(--label3)">ms</small></div><div class="tech-sub" style="font-size:11px">${gct0 < 260 ? '效率良好' : '略长'}</div></div>
    <div class="glass tech-item" style="padding:16px 18px"><div class="tech-lbl">垂直振幅</div><div class="tech-val" style="font-size:22px">${vo0.toFixed(1)} <small style="font-size:12px;color:var(--label3)">cm</small></div><div class="tech-sub" style="font-size:11px">垂直比 ${vr0.toFixed(1)}%</div></div>
  </div>
  <div class="glass" style="margin-top:12px;padding:18px 20px">
    <p style="color:var(--label2);font-size:13px">
      步频 <strong style="color:var(--label)">${cad0.toFixed(0)} spm</strong>，
      步幅 <strong style="color:var(--label)">${str0.toFixed(2)} m</strong>，
      触地 <strong style="color:var(--label)">${gct0.toFixed(0)} ms</strong>，
      垂直比 <strong style="color:var(--label)">${vr0.toFixed(1)}%</strong>。
      ${Math.abs(strChg) > 0.03
        ? `本次配速变化主要来自<strong style="color:var(--label)">步幅调整（${strChg > 0 ? '增大' : '减小'} ${Math.abs(strChg).toFixed(2)} m）</strong>，步频基本稳定，说明跑步节奏控制得当。`
        : `步频与步幅基本稳定，配速变化主要来自<strong style="color:var(--label)">整体节奏的微调</strong>，技术动作一致性良好。`}
      ${gct0 > 270 ? '触地时间偏长，注意落地时脚掌靠近重心，避免过度前伸。' : ''}
    </p>
  </div>
</section>

<section class="sec">
  <div class="sec-head"><div class="sec-idx">07</div><h2>综合分析</h2></div>
  <p class="lead">本次训练做对了什么，有哪些需要留意</p>
  <div class="grid2">
    <div class="glass note-item" style="padding:20px 22px">
      <span class="tag t-good">做得好的</span>
      <h4 style="margin-bottom:6px">训练亮点</h4>
      <ul style="font-size:13px">
        <li><strong>距离提升 ${distChg.toFixed(1)}%</strong>，在配速不退的前提下把单次跑量从 ${d1.toFixed(1)} km 提到 ${d0.toFixed(1)} km，有氧容量在扩。</li>
        <li><strong>配速${paceChg >= 0 ? '提升' : '略降'}</strong>，本次 ${pace0Str}，${paceChg >= 0 ? `比上次 ${pace1Str} 快了 ${Math.abs(pace0 - pace1).toFixed(0)} 秒/km` : `比上次慢 ${Math.abs(pace0 - pace1).toFixed(0)} 秒/km`}。</li>
        <li><strong>技术稳定</strong>，步频 ${cad0.toFixed(0)} spm、步幅 ${str0.toFixed(2)} m 均处于良好区间，触地时间 ${gct0.toFixed(0)} ms。</li>
        ${today.averageHR < r4Hr + 3
          ? `<li><strong>心率可控</strong>，平均 ${today.averageHR} bpm 与近 4 次均值（${r4Hr.toFixed(0)} bpm）接近，说明体能已适应这个强度。</li>`
          : `<li><strong>心率上升</strong>，平均 ${today.averageHR} bpm 高于近 4 次均值 ${r4Hr.toFixed(0)} bpm，注意是否与睡眠/疲劳有关。</li>`}
      </ul>
    </div>
    <div class="glass note-item" style="padding:20px 22px">
      <span class="tag t-warn">需要留意</span>
      <h4 style="margin-bottom:6px">风险与约束</h4>
      <ul style="font-size:13px">
        ${highPct > 45
          ? `<li><strong>高强度占比 ${highPct.toFixed(1)}%</strong>，这是一次实打实的质量课，24-48 小时内不要再安排强度。</li>`
          : `<li><strong>强度结构合理</strong>，高强度占比 ${highPct.toFixed(1)}%，可作为常规训练课保留。</li>`}
        ${load >= 120
          ? `<li><strong>训练负荷 ${load}</strong>，处于较高区间，建议接下来 1-2 天以 E 跑或休息过渡。</li>`
          : `<li><strong>训练负荷 ${load}</strong>，处于可恢复区间。</li>`}
        ${hrChg > 6
          ? `<li><strong>心率较上次高 ${hrChg} bpm</strong>，在配速相近的情况下心率偏高，提示恢复不足或环境温度影响。</li>`
          : `<li><strong>心率较上次${hrChg >= 0 ? '略升' : '下降'} ${Math.abs(hrChg)} bpm</strong>，${hrChg <= 0 ? '心血管适应在变好。' : '在正常波动范围内。'}</li>`}
        <li><strong>单次距离已到 ${d0.toFixed(1)} km</strong>，若目标含半马，需要在下阶段加入 14-16 km 的长距离课。</li>
      </ul>
    </div>
  </div>
</section>

<section class="sec">
  <div class="sec-head"><div class="sec-idx">08</div><h2>训练建议</h2></div>
  <p class="lead">基于本次数据的具体下一步</p>

  <div class="glass note-item" style="padding:20px 22px;margin-bottom:12px">
    <span class="tag t-info">未来 3 天</span>
    <h4 style="margin-bottom:6px">恢复与过渡</h4>
    <ul style="font-size:13px">
      <li><strong>明天：</strong>${load >= 120 ? '完全休息或 30 分钟走路/游泳，不跑。' : '30-40 分钟 E 跑（心率 125-138 bpm），配速可比本次慢 40-60 秒。'}</li>
      <li><strong>后天：</strong>40-50 分钟有氧跑，心率控制在 Z2（130-145 bpm），配速 6'30" 左右。</li>
      <li><strong>第 3 天：</strong>若身体感觉良好，可安排一次 6×800m 间歇（配速约 5'20"-5'30"，组间慢跑 400m）。</li>
      <li><strong>睡眠：</strong>训练日保证 7.5 小时以上，深睡 ≥ 1.4 小时；睡眠不足时宁可降强度。</li>
    </ul>
  </div>

  <div class="glass note-item" style="padding:20px 22px;margin-bottom:12px">
    <span class="tag t-info">未来 2-4 周</span>
    <h4 style="margin-bottom:6px">训练结构</h4>
    <ul style="font-size:13px">
      <li><strong>周跑量：</strong>按本次节奏，建议每周 3-4 次，周量 ${(d0 * 3.5).toFixed(0)}-${(d0 * 4).toFixed(0)} km，单次增幅不超过 10%。</li>
      <li><strong>质量课 1 次/周：</strong>节奏跑 5-6 km @ ${pace0Str} 附近，或 6×800m 间歇。</li>
      <li><strong>长距离 1 次/周：</strong>从 ${Math.max(12, Math.round(d0 + 2))} km 起，每 1-2 周加 1-1.5 km，配速 6'30"-6'50"。</li>
      <li><strong>其余为 E 跑：</strong>心率 125-140 bpm，把有氧底子做厚。</li>
      <li><strong>力量：</strong>每周 2 次、每次 20 分钟（深蹲、单腿硬拉、提踵），提升抗伤能力与跑步经济性。</li>
    </ul>
  </div>

  <div class="glass note-item" style="padding:20px 22px">
    <span class="tag t-good">目标参考</span>
    <h4 style="margin-bottom:6px">阶段性目标</h4>
    <ul style="font-size:13px">
      <li><strong>1 个月：</strong>10 km 稳定在 ${fmtPace(goal1m)} 以内，周量稳定 35-40 km。</li>
      <li><strong>3 个月：</strong>完成一次 15-16 km 长距离；半马目标约 ${Math.floor(halfGoalMin / 60)} 小时 ${halfGoalMin % 60} 分。</li>
      <li><strong>6 个月：</strong>10 km 冲击 ${fmtPace(goal6m)}，半马跑进 1 小时 45 分。</li>
      <li><strong>检验方式：</strong>每 4 周做一次 5 km 全力测试，跟踪真实进步而非只看训练配速。</li>
    </ul>
  </div>
</section>
`;

    const desktopCSS = `
body{padding:44px 22px 90px;font-size:15px}
.wrap{max-width:1080px}
.hero{padding:34px 36px 30px}
.hero h1{font-size:33px;margin-bottom:10px}
.hero-sub{font-size:14.5px;margin-top:10px}
.hero-stats{display:flex;flex-wrap:wrap;gap:8px 0;margin-top:26px}
.hero-stats div{padding:0 22px;border-left:1px solid var(--hair)}
.hero-stats div:first-child{padding-left:0;border-left:none}
.hero-stats span{display:block;font-size:11.5px;color:var(--label3)}
.hero-stats b{display:block;font-size:22px;font-weight:700;margin-top:3px;font-variant-numeric:tabular-nums}
.hero-stats b small{font-size:12px;font-weight:550;color:var(--label3);margin-left:2px}
.sec{margin-top:44px}
.sec h2{font-size:21px}
.lead{font-size:14px;margin:6px 0 16px 4px}
.glass{padding:24px 28px}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:14px}
.grid4{display:grid;grid-template-columns:repeat(4,1fr);gap:14px}
.kpi{padding:18px 20px}
.kpi .lbl{font-size:12px}
.kpi .val{font-size:27px;margin-top:5px}
.kpi .delta{font-size:12px;margin-top:5px}
.zone-name{font-size:12px}
.zone-track{height:8px}
.zone-val{width:52px;font-size:12.5px}
.zone-time{width:56px;font-size:12px}
.zone-row{padding:5px 0}
.cmp-name{font-size:13.5px}
.cmp-cur{font-size:15px}
.cmp-prev{font-size:13px}
.badge{font-size:11.5px;padding:2px 8px}
.card-h h3{font-size:14.5px}
.card-h .meta{font-size:11.5px}
.tech-lbl{font-size:11.5px}
.note-item h4{font-size:14.5px}
.track-card{padding:24px 28px}
.track-body{display:flex;gap:18px;margin-top:14px;align-items:stretch}
.track-map{flex:0 0 72%;background:radial-gradient(60% 60% at 50% 40%,rgba(10,132,255,.08),transparent 70%),rgba(255,255,255,.02);border:1px solid var(--hair);border-radius:16px;overflow:hidden;height:300px}
.track-svg{display:block;width:100%;height:100%}
.track-line{filter:drop-shadow(0 2px 8px rgba(10,132,255,.45))}
.track-dot{stroke:rgba(255,255,255,.85);stroke-width:2}
.map-hint{margin-top:10px;font-size:11px;color:var(--label2);line-height:1.5;background:rgba(10,132,255,.08);border:1px solid rgba(10,132,255,.22);border-radius:10px;padding:8px 12px}
.map-fallback{display:flex;align-items:center;justify-content:center;height:100%;color:var(--label3);font-size:13px;text-align:center;padding:0 16px}
.map-pin{width:24px;height:24px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:700;color:#fff;box-shadow:0 2px 6px rgba(0,0,0,.4)}
.map-pin.start{background:#30D158}
.map-pin.end{background:#FF453A}
.track-stats{flex:1 1 auto;display:flex;flex-direction:column;gap:12px}
.track-stats div{padding:14px 16px;background:rgba(255,255,255,.04);border-radius:12px;display:flex;align-items:center;justify-content:space-between;flex:1 1 0}
.track-stats span{font-size:12px;color:var(--label3)}
.track-stats b{font-size:18px;font-weight:710;font-variant-numeric:tabular-nums}
.track-stats b small{font-size:11px;color:var(--label3);font-weight:550}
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
.card-h{margin-bottom:10px}
.card-h h3{font-size:13px}
.card-h .meta{font-size:10px}
.zone-name{font-size:10.5px;width:54px}
.zone-track{height:6px}
.zone-val{width:42px;font-size:11px}
.zone-time{width:44px;font-size:10.5px}
.zone-row{padding:3px 0;gap:7px}
.cmp-row{padding:8px 0;gap:8px}
.cmp-name{font-size:12px;min-width:52px;flex:0 0 52px}
/* 手机端：4 列按比例平均分配整宽，列间自然拉开 */
.cmp-vals{
  grid-template-columns:1.3fr 0.5fr 1.3fr 1fr !important;
  column-gap:clamp(5px, 1.8vw, 14px) !important;
}
.cmp-arrow{font-size:11px}
.cmp-cur{font-size:13px}
.cmp-prev{font-size:11px}
.cmp-vals .badge{min-width:0;font-size:10px;padding:2px 6px}
.tech-item{padding:12px 12px !important}
.tech-lbl{font-size:10px}
.tech-sub{font-size:9.5px !important}
.note-item{padding:16px 16px !important}
.note-item h4{font-size:13px}
.note-item p,.note-item li{font-size:12px}
.note-item ul{margin-left:1em}
.tag{font-size:10px;padding:2px 7px}
.divider{margin:10px 0}
.tech-val{font-size:19px !important}
.tech-val small{font-size:10px !important}
.track-card{padding:16px 16px}
.track-body{display:flex;flex-direction:column;gap:20px;margin-top:10px}
.track-map{flex:0 0 auto;height:220px;border-radius:16px;overflow:hidden}
.track-stats{display:flex;flex-direction:row;flex-wrap:wrap;gap:9px}
.track-stats div{flex:0 0 calc(50% - 5px);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;padding:10px 8px;background:rgba(255,255,255,.04);border-radius:12px}
.track-stats span{font-size:10px;margin:0;color:var(--label3)}
.track-stats b{font-size:16px;font-variant-numeric:tabular-nums}
.track-stats b small{font-size:10px;color:var(--label3);font-weight:550}
`;

    const desktopHTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>今日跑步数据分析 · ${dateStr}</title>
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
<title>今日跑步数据分析 · ${dateStr}</title>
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
<title>今日跑步数据分析</title>
<style>body{margin:0;background:#08090d}</style>
</head>
<body>

<script>
(function(){
  var w = window.innerWidth || 0;
  var ua = navigator.userAgent || '';
  var isMobile = w <= 860 || /Android|iPhone|iPad|iPod|Mobile|MicroMessenger/i.test(ua);
  location.replace(isMobile ? 'today-mobile.html' : 'today-desktop.html');
})();
</script>
</body>
</html>`;

    fs.writeFileSync(path.join(REPORT_SITE, 'today-desktop.html'), desktopHTML, 'utf-8');
    fs.writeFileSync(path.join(REPORT_SITE, 'today-mobile.html'), mobileHTML, 'utf-8');
    fs.writeFileSync(path.join(REPORT_SITE, 'today.html'), routerHTML, 'utf-8');

    console.log('   ✅ today-desktop.html (电脑版)');
    console.log('   ✅ today-mobile.html  (手机版)');
    console.log('   ✅ today.html         (设备自动路由)');
    console.log('');
    console.log('✅ 今日报告生成完成（数据同源，布局分端）');

} catch (error) {
    console.error('❌ 生成失败:', error.message);
    console.error(error.stack);
    process.exit(1);
}
