/**
 * Garmin 登录 + 数据抓取（程序化账密自动登录，无需手动浏览器登录）
 *
 * 用法:
 *   GARMIN_USER=<邮箱> GARMIN_PASS=<密码> node fetch.cjs [选项]
 *   或先写 <home>/.cred.json {"user":"邮箱","pass":"密码"}（脚本登录后立即删除该文件）
 *
 * 选项 / 环境变量:
 *   --region cn|com   GARMIN_REGION   账号区（默认 cn 中国站，com 国际站）
 *   --days <n>        GARMIN_DAYS     活动抓取天数（默认 14）
 *   --visible                       登录窗口可见（2FA/验证码时自动切换）
 *   --home <dir>                    数据目录（默认 ./garmin-data）
 *
 * 流程:
 *   1. 若 session.json 有效 → 直接抓取（免登录）
 *   2. 否则打开 Garmin 登录页 → 自动填账密提交（默认无头）
 *   3. 遇 2FA / 验证码 / 风控 → 自动切换可见窗口，等待用户完成后继续（最多 4 分钟）
 *   4. 抓取活动列表 + 最新活动明细(轨迹) + 近 7 天睡眠
 *
 * 输出（写入 <home>/data/）:
 *   activities.json / activities-recent.json / sleep.json / latest-raw.json / session.json
 *
 * 数据安全: 抓取失败绝不覆盖已有好数据（只写 latest-failed.json，非零退出码）。
 */
const path = require("path");
const fs = require("fs");

// ---------- 参数 ----------
function argVal(name, envName, dflt) {
  const i = process.argv.indexOf("--" + name);
  if (i >= 0 && process.argv[i + 1]) return process.argv[i + 1];
  if (process.env[envName]) return process.env[envName];
  return dflt;
}
const HOME = path.resolve(argVal("home", "GARMIN_HOME", path.join(process.cwd(), "garmin-data")));
const DATA = path.join(HOME, "data");
const REGION = (argVal("region", "GARMIN_REGION", "cn") || "cn").toLowerCase();
const DAYS = parseInt(argVal("days", "GARMIN_DAYS", "14"), 10) || 14;
const SLEEP_DAYS = 7;
const FORCE_VISIBLE = process.argv.includes("--visible");

const CN = REGION !== "com";
const HOST = CN ? "https://connect.garmin.cn" : "https://connect.garmin.com";
const SSO_HOST = CN ? "https://sso.garmin.cn" : "https://sso.garmin.com";
const LOCALE = CN ? "zh_CN" : "en_US";

fs.mkdirSync(DATA, { recursive: true });

// ---------- 凭据（优先环境变量；否则读 .cred.json 并在登录后立即删除） ----------
function readCredentials() {
  let user = process.env.GARMIN_USER || process.env.GARMIN_EMAIL || "";
  let pass = process.env.GARMIN_PASS || process.env.GARMIN_PASSWORD || "";
  const credFile = path.join(HOME, ".cred.json");
  if ((!user || !pass) && fs.existsSync(credFile)) {
    try {
      const c = JSON.parse(fs.readFileSync(credFile, "utf-8"));
      user = user || c.user || c.email || "";
      pass = pass || c.pass || c.password || "";
    } catch (e) { /* 解析失败忽略 */ }
  }
  return { user, pass, credFile };
}
function wipeCredentialFile(credFile) {
  try {
    if (fs.existsSync(credFile)) {
      fs.writeFileSync(credFile, "0".repeat(64));
      fs.unlinkSync(credFile);
      console.log("已删除凭据临时文件 .cred.json");
    }
  } catch (e) { console.log("⚠️ 删除 .cred.json 失败，请手动删除:", credFile); }
}

// ---------- 浏览器定位 ----------
function findBrowser() {
  const candidates = [
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium-browser",
  ];
  for (const p of candidates) if (fs.existsSync(p)) return p;
  return null; // 让 playwright-core 自己找
}

function loadPlaywright() {
  const tryPaths = [
    path.join(__dirname, "node_modules", "playwright-core"),
    path.join(__dirname, "..", "node_modules", "playwright-core"),
    "playwright-core",
  ];
  for (const p of tryPaths) {
    try { return require(p); } catch (e) { /* 继续尝试 */ }
  }
  console.log("❌ 缺少 playwright-core，请先安装:");
  console.log(`   cd "${__dirname}" && npm install playwright-core`);
  process.exit(3);
}

// ---------- 登录 URL ----------
function signinUrl() {
  const svc = encodeURIComponent(HOST + "/modern");
  const wh = encodeURIComponent(HOST);
  return `${SSO_HOST}/sso/signin?service=${svc}&webhost=${wh}&source=${encodeURIComponent(HOST + "/signin")}` +
    `&redirectAfterAccountLoginUrl=${svc}&redirectAfterAccountCreationUrl=${svc}` +
    `&gauthHost=${encodeURIComponent(SSO_HOST + "/sso")}&locale=${LOCALE}&id=gauth-widget` +
    `&clientId=GarminConnect&rememberMeShown=true&rememberMeChecked=false` +
    `&createAccountShown=true&openCreateAccount=false&displayNameShown=false` +
    `&consumeServiceTicket=false&initialFocus=true&embedWidget=false&generateExtraServiceTicket=true`;
}

// ---------- 主流程 ----------
(async () => {
  const { chromium } = loadPlaywright();
  const cred = readCredentials();
  const sessionFile = path.join(DATA, "session.json");

  const browserOpts = { headless: !FORCE_VISIBLE };
  const exe = findBrowser();
  if (exe) browserOpts.executablePath = exe;

  const ctxOpts = {
    viewport: { width: 1280, height: 900 },
    userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0",
    locale: CN ? "zh-CN" : "en-US",
    ignoreHTTPSErrors: true,
  };

  let browser = await chromium.launch(browserOpts);
  let ctx = await browser.newContext(ctxOpts);

  // ===== 1. 尝试用已保存会话直接抓取 =====
  let loggedIn = false;
  if (fs.existsSync(sessionFile)) {
    try {
      const saved = JSON.parse(fs.readFileSync(sessionFile, "utf-8"));
      if (Array.isArray(saved.cookies) && saved.cookies.length) {
        await ctx.addCookies(saved.cookies);
        const probe = await ctx.request.get(
          `${HOST}/gc-api/activitylist-service/activities/search/activities?start=0&limit=1`,
          { headers: { Accept: "application/json" }, failOnStatusCode: false }
        );
        if (probe.status() === 200) {
          loggedIn = true;
          console.log("✅ 使用已保存会话（免登录）");
        } else {
          console.log(`会话已失效（HTTP ${probe.status()}），重新登录…`);
          await ctx.clearCookies();
        }
      }
    } catch (e) {
      console.log("session.json 解析失败，重新登录…");
    }
  }

  // ===== 2. 登录 =====
  if (!loggedIn) {
    if (!cred.user || !cred.pass) {
      console.log("❌ 缺少凭据。请设置环境变量 GARMIN_USER / GARMIN_PASS，或在 " + path.join(HOME, ".cred.json") + ' 写入 {"user":"邮箱","pass":"密码"}');
      await browser.close();
      process.exit(2);
    }
    console.log(`登录 Garmin ${CN ? "中国站" : "国际站"}: ${cred.user}`);
    const page = await ctx.newPage();
    await page.goto(signinUrl(), { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.waitForTimeout(1500);

    // 自动填写账密
    const fillOk = await (async () => {
      for (const sel of ["#username", 'input[name="username"]', "#input-username", 'input[type="email"]']) {
        const el = await page.$(sel);
        if (el) { await el.fill(cred.user); return true; }
      }
      return false;
    })();
    for (const sel of ["#password", 'input[name="password"]', "#input-password", 'input[type="password"]']) {
      const el = await page.$(sel);
      if (el) { await el.fill(cred.pass); break; }
    }
    if (!fillOk) {
      console.log("⚠️ 未找到用户名输入框（页面结构可能变化），尝试继续…");
    }
    // 提交
    for (const sel of ['#gauth-widget button[type="submit"]', "button.btn-primary", "#gauth-widget .button-primary", 'button[type="submit"]', ".login-button", "#login-btn"]) {
      const btn = await page.$(sel);
      if (btn) { await btn.click().catch(() => {}); break; }
    }
    // 有些版本是回车提交
    await page.keyboard.press("Enter").catch(() => {});

    // 等待登录落地 / 检测 2FA
    const deadline = Date.now() + 25000;
    let needHuman = false;
    while (Date.now() < deadline) {
      await page.waitForTimeout(1000);
      const url = page.url();
      if (url.includes("/modern") && !url.includes("sso.")) { loggedIn = true; break; }
      const bodyText = await page.evaluate(() => document.body ? document.body.innerText : "").catch(() => "");
      if (/验证|验证码|verification|two.step|2FA|security code|CAPTCHA|人机验证|Enter the code/i.test(bodyText)) {
        needHuman = true;
        break;
      }
    }

    // 2FA / 验证码 / 登录未落地 → 切换可见窗口人工完成
    if (!loggedIn && (needHuman || FORCE_VISIBLE)) {
      console.log("🔑 需要人工验证（2FA/验证码/风控）。正在打开可见浏览器窗口…");
      console.log("请在弹出的浏览器中完成验证并登录，脚本会自动继续（最多等待 4 分钟）");
      await ctx.close();
      browser = await chromium.launch({ ...browserOpts, headless: false, args: ["--start-maximized"] });
      ctx = await browser.newContext(ctxOpts);
      const p2 = await ctx.newPage();
      await p2.goto(signinUrl(), { waitUntil: "domcontentloaded", timeout: 60000 });
      // 预填账密（若页面有表单）
      await p2.waitForTimeout(1500);
      for (const sel of ["#username", 'input[name="username"]']) { const el = await p2.$(sel); if (el) { await el.fill(cred.user).catch(() => {}); break; } }
      for (const sel of ["#password", 'input[name="password"]']) { const el = await p2.$(sel); if (el) { await el.fill(cred.pass).catch(() => {}); break; } }

      const deadline2 = Date.now() + 240000;
      while (Date.now() < deadline2) {
        await p2.waitForTimeout(2000);
        const url = p2.url();
        if (url.includes("/modern") && !url.includes("sso.")) { loggedIn = true; break; }
      }
    } else if (!loggedIn) {
      // 无头登录失败且非 2FA → 给出诊断信息
      const url = page.url();
      const bodyText = await page.evaluate(() => document.body ? document.body.innerText.slice(0, 500) : "").catch(() => "");
      console.log("❌ 自动登录失败");
      console.log("当前 URL:", url);
      console.log("页面片段:", bodyText.replace(/\s+/g, " ").slice(0, 200));
      console.log("提示: 可加 --visible 重试（弹出浏览器人工登录），或检查账密/网络");
      await browser.close();
      process.exit(2);
    }

    if (loggedIn) {
      // 保存会话 cookies
      const cookies = await ctx.cookies();
      fs.writeFileSync(sessionFile, JSON.stringify({ cookies, savedAt: new Date().toISOString(), region: REGION }, null, 2));
      console.log(`✅ 登录成功，会话已保存 -> data/session.json`);
    } else {
      console.log("❌ 等待验证超时，登录未完成");
      await browser.close();
      process.exit(2);
    }
  }

  // 登录成功后立即删除凭据文件
  wipeCredentialFile(cred.credFile);

  // ===== 3. 抓取数据（页面内 fetch，带会话 cookie + CSRF） =====
  console.log(`抓取最近 ${DAYS} 天活动 + ${SLEEP_DAYS} 天睡眠…`);
  const page = await ctx.newPage();
  await page.goto(HOST + "/modern", { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForTimeout(2500);

  const res = await page.evaluate(async ({ days, sleepDays }) => {
    const csrf = document.querySelector('meta[name="csrf-token"]')?.content || "";
    const H = { Accept: "application/json", "connect-csrf-token": csrf };
    const get = async (u) => {
      try {
        const r = await fetch(u, { credentials: "include", headers: H });
        const t = await r.text();
        return { status: r.status, body: t };
      } catch (e) {
        return { status: 0, body: String(e) };
      }
    };
    const startDate = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
    const list = await get(`/gc-api/activitylist-service/activities/search/activities?start=0&limit=50&startDate=${startDate}`);
    let acts = [];
    try { acts = JSON.parse(list.body); } catch {}
    const out = { csrfFound: !!csrf, listStatus: list.status, listLen: list.body.length, acts, extra: {}, sleep: {} };

    if (Array.isArray(acts) && acts.length) {
      const id = acts[0].activityId;
      out.id = id;
      const probes = {
        summary: `/gc-api/activity-service/activity/${id}`,
        details: `/gc-api/activity-service/activity/${id}/details?maxChartSize=2000&maxPolylineSize=4000`,
        splits: `/gc-api/activity-service/activity/${id}/splits`,
        hrZones: `/gc-api/activity-service/activity/${id}/hrTimeInZones`,
        weather: `/gc-api/activity-service/activity/${id}/weather`,
      };
      for (const [k, u] of Object.entries(probes)) out.extra[k] = await get(u);
    }
    // 睡眠
    const dates = Array.from({ length: sleepDays }, (_, i) =>
      new Date(Date.now() - i * 86400000).toISOString().slice(0, 10)
    );
    for (const d of dates) {
      const r = await get(`/gc-api/sleep-service/sleep/dailySleepData?date=${d}&nonSleepBufferMinutes=60`);
      try {
        const j = JSON.parse(r.body);
        if (j && j.dailySleepDTO && j.dailySleepDTO.sleepTimeSeconds > 0) out.sleep[d] = r.body;
      } catch {}
    }
    return out;
  }, { days: DAYS, sleepDays: SLEEP_DAYS });

  await page.close();

  // ===== 4. 校验 + 落盘（失败不覆盖好数据） =====
  console.log("list:", res.listStatus, "activities:", (res.acts || []).length, "| sleep:", Object.keys(res.sleep || {}).length, "天 | 详情:", Object.keys(res.extra || {}).map(k => k + ":" + res.extra[k].status).join(" "));
  if (!res.acts || !res.acts.length) {
    fs.writeFileSync(path.join(DATA, "latest-failed.json"), JSON.stringify(res, null, 2));
    const expired = res.listStatus === 404 || res.listStatus === 401 || res.listStatus === 403;
    console.log(expired
      ? "❌ 会话失效或无权限（HTTP " + res.listStatus + "），请重新运行登录"
      : "❌ 抓取失败，未改动已有数据（现场存 latest-failed.json）");
    await browser.close();
    process.exit(1);
  }

  fs.writeFileSync(path.join(DATA, "latest-raw.json"), JSON.stringify(res, null, 2));
  fs.writeFileSync(path.join(DATA, "activities-recent.json"), JSON.stringify(res.acts, null, 2));

  // 活动历史合并（按 activityId 去重）
  const actPath = path.join(DATA, "activities.json");
  let all = [];
  if (fs.existsSync(actPath)) {
    try { all = JSON.parse(fs.readFileSync(actPath, "utf-8")); } catch {}
  }
  const byId = new Map(all.map(a => [a.activityId, a]));
  for (const a of res.acts) byId.set(a.activityId, a);
  all = Array.from(byId.values()).sort((x, y) => (x.startTimeLocal < y.startTimeLocal ? 1 : -1));
  fs.writeFileSync(actPath, JSON.stringify(all, null, 2));

  // 睡眠增量合并
  const sleepPath = path.join(DATA, "sleep.json");
  let sleepAll = {};
  if (fs.existsSync(sleepPath)) {
    try { sleepAll = JSON.parse(fs.readFileSync(sleepPath, "utf-8")); } catch {}
  }
  Object.assign(sleepAll, res.sleep);
  fs.writeFileSync(sleepPath, JSON.stringify(sleepAll, null, 2));

  console.log(`✅ 活动: 抓取 ${res.acts.length} 条 → 历史共 ${all.length} 条`);
  console.log(`✅ 睡眠: 抓取 ${Object.keys(res.sleep).length} 天 → 历史共 ${Object.keys(sleepAll).length} 天`);
  console.log("SAVED -> data/activities.json, data/sleep.json (+ latest-raw.json)");

  await browser.close();
  process.exit(0);
})().catch((e) => {
  console.log("❌ 运行异常:", e.message);
  process.exit(1);
});
