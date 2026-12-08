/**
 * 可选的私有访问密码层。
 * 在 build_report.cjs 后运行，注入到所有 HTML：
 *  - 页面最前面渲染全屏密码门（SHA-256 校验，不设服务器）
 *  - 通过后写入 localStorage，之后不再询问
 * 用法: node add-access-gate.cjs --home <dir> --password <pwd>
 * 不传 --password 则跳过（公开模式）。
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

function arg(name, dflt) {
  const i = process.argv.indexOf("--" + name);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--")
    ? process.argv[i + 1] : dflt;
}

const HOME = path.resolve(arg("home", process.env.GARMIN_HOME || "./garmin-data"));
const OUT = path.join(HOME, "report");
const password = arg("password", "");

if (!password) {
  console.log("ℹ️  未提供 --password，保持公开访问模式");
  process.exit(0);
}

const hash = crypto.createHash("sha256").update(password, "utf8").digest("hex");
const gateScript = `
<script>
(function(){
  var GATE_HASH = "${hash}";
  try {
    if (localStorage.getItem("gr_access_ok") === GATE_HASH) return;
    var input = prompt("本报告为私人数据，请输入访问密码：");
    if (input !== null) {
      var bytes = new TextEncoder().encode(input);
      return crypto.subtle.digest("SHA-256", bytes).then(function(buf){
        var hex = Array.from(new Uint8Array(buf)).map(function(b){return b.toString(16).padStart(2,"0")}).join("");
        if (hex === GATE_HASH) {
          localStorage.setItem("gr_access_ok", GATE_HASH);
          return;
        }
        document.documentElement.innerHTML = "<body style=\\"display:grid;place-items:center;height:100vh;background:#07080c;color:#f5f5f7;font-family:-apple-system,sans-serif\\"><div style=\\"text-align:center\\"><div style=\\"font-size:42px\\">🔒</div><div style=\\"margin-top:12px;color:#8e8e9a\\">密码错误，刷新页面重试</div></div></body>";
        throw new Error("denied");
      });
    }
    document.documentElement.innerHTML = "<body style=\\"display:grid;place-items:center;height:100vh;background:#07080c;color:#f5f5f7;font-family:-apple-system,sans-serif\\"><div style=\\"text-align:center\\"><div style=\\"font-size:42px\\">🔒</div><div style=\\"margin-top:12px;color:#8e8e9a\\">需要访问密码</div></div></body>";
    throw new Error("denied");
  } catch (e) { if (e && e.message === "denied") throw e; }
})();
</script>`;

let patched = 0;
for (const f of fs.readdirSync(OUT)) {
  if (!f.endsWith(".html")) continue;
  const p = path.join(OUT, f);
  let html = fs.readFileSync(p, "utf-8");
  if (html.includes("GATE_HASH")) continue;
  if (!/<head[^>]*>/i.test(html)) continue;
  html = html.replace(/<head[^>]*>/i, (m) => m + gateScript);
  fs.writeFileSync(p, html, "utf-8");
  patched++;
}
console.log(`🔒 密码门已注入 ${patched} 个页面（SHA-256: ${hash.slice(0, 12)}…）`);
