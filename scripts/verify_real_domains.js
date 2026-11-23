/* 全量复核名录域名：DNS-over-HTTPS 查 A 记录 + curl 四路实测 + 抓首页 <title>
   产出 verify-out.json（含 dns 状态），供 build_real_companies.js 回写。
   用法：node scripts/verify_real_domains.js [并发数，默认 8]

   ⚠️ 判据（三层，缺一不可）：
     ① dns  = Google DoH 的 Status。0 = 真实注册；3 = NXDOMAIN（域名不存在 → 必须剔除）；
     ② reach= curl 依次试 https / https+www / http / http+www，取**第一个真正打开的那条**；
     ③ title= 落地页 <title>，用来核对「域名是否还在这个品牌手上」（被抢注的会不符）。
   ⚠️ 网关拦截页（本机 DNS 被劫持时返回的 200 过滤页）一律判 0，不算可达。 */
const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");
const { promisify } = require("util");
const execFileP = promisify(execFile);

const DIR = path.join(__dirname, "..");
const CONC = Number(process.argv[2]) || 8;
global.window = {};
require(path.join(DIR, "data-real-companies.js"));
const REAL = window.FAL_REAL || [];

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

async function curl(args) {
  try {
    const { stdout } = await execFileP("curl", args, { encoding: "utf8", timeout: 40000, maxBuffer: 8 * 1024 * 1024 });
    return stdout;
  } catch (e) { return ""; }
}
async function doh(name) {
  const out = await curl(["-s", "--max-time", "10", "--noproxy", "*",
    "https://dns.google/resolve?name=" + encodeURIComponent(name) + "&type=A"]);
  try { const j = JSON.parse(out); return { status: j.Status, ips: (j.Answer || []).map(a => a.data) }; }
  catch (e) { return { status: -1, ips: [] }; }
}
async function status(url) {
  const out = await curl(["-s", "-o", "/dev/null", "-w", "%{http_code}|%{url_effective}", "-L",
    "--max-time", "12", "--noproxy", "*", "-A", UA, url]);
  const [code, eff] = (out || "000|").split("|");
  return { code: parseInt(code, 10) || 0, eff: eff || url };
}
/* 常见命名实体表（够用即可，不引外部依赖） */
const NAMED = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  hellip: "…", mdash: "—", ndash: "–", rsquo: "’", lsquo: "‘",
  ldquo: "“", rdquo: "”", trade: "™", reg: "®", copy: "©",
  middot: "·", bull: "•", deg: "°", eacute: "é", egrave: "è",
  agrave: "à", ccedil: "ç", uuml: "ü", ouml: "ö", auml: "ä",
  szlig: "ß", Auml: "Ä", Ouml: "Ö", Uuml: "Ü"
};
function decodeEntities(s) {
  return String(s)
    .replace(/&#x([0-9a-fA-F]+);/g, function (_, h) {
      try { return String.fromCodePoint(parseInt(h, 16)); } catch (e) { return _; }
    })
    .replace(/&#(\d+);/g, function (_, d) {
      try { return String.fromCodePoint(parseInt(d, 10)); } catch (e) { return _; }
    })
    .replace(/&([a-zA-Z]+);/g, function (m, n) {
      return NAMED.hasOwnProperty(n) ? NAMED[n] : m;
    });
}
async function title(url) {
  const html = await curl(["-s", "-L", "--max-time", "12", "--noproxy", "*", "-A", UA, url]);
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  /* 解 HTML 实体：命名实体（&amp; / &Uuml; / &quot; …）+ 十进制 / 十六进制数字实体（&#x27; / &#8211;）。
     2026-10-20 发现 SGS / DS Smith / TÜV Rheinland 三家标题带 &#x27; &#x2013; &Uuml; ——
     只解 &amp; 会让这些原文以乱码形式出现在「命中依据」里。 */
  return m ? decodeEntities(m[1].replace(/\s+/g, " ").trim()).slice(0, 140) : "";
}
/* 网关 / 防火墙过滤页：返回 200 但不是真站点 */
function isGateway(u, t) {
  return /1\.1\.1\.2|urlfilter|sangfor|深信服|webblock/i.test(u || "") ||
         /深信服|上网行为管理|防火墙/i.test(t || "");
}

async function one(r) {
  const d = await doh(r.dm);
  if (d.status !== 0) {
    return { nm: r.nm, dm: r.dm, dns: d.status, reach: 0, url: "https://" + r.dm, title: "" };
  }
  const tries = ["https://" + r.dm, "https://www." + r.dm, "http://" + r.dm, "http://www." + r.dm];
  let hit = null;
  for (const u of tries) {
    const s = await status(u);
    if (!s.code) continue;
    if (isGateway(s.eff, "")) continue;
    hit = { url: s.eff || u, code: s.code };
    if (s.code < 400 || s.code === 403 || s.code === 429) break;
  }
  if (!hit) return { nm: r.nm, dm: r.dm, dns: d.status, reach: 0, url: "https://" + r.dm, title: "" };
  const t = (hit.code < 400) ? await title(hit.url) : "";
  if (isGateway(hit.url, t)) {
    return { nm: r.nm, dm: r.dm, dns: d.status, reach: 0, url: "https://" + r.dm, title: "" };
  }
  return { nm: r.nm, dm: r.dm, dns: d.status, reach: hit.code, url: hit.url, title: t };
}

(async function () {
  const out = new Array(REAL.length);
  let i = 0, done = 0;
  async function worker() {
    while (true) {
      const k = i++;
      if (k >= REAL.length) return;
      out[k] = await one(REAL[k]);
      done++;
      const o = out[k];
      process.stderr.write(`[${done}/${REAL.length}] ${o.nm.slice(0, 24).padEnd(24)} dns=${o.dns} ${String(o.reach).padStart(3)} ${o.url}  ${(o.title || "").slice(0, 40)}\n`);
    }
  }
  await Promise.all(Array.from({ length: CONC }, worker));

  fs.writeFileSync(path.join(DIR, "verify-out.json"), JSON.stringify(out, null, 1));
  const dist = out.reduce(function (a, r) { a[r.reach] = (a[r.reach] || 0) + 1; return a; }, {});
  const nx = out.filter(r => r.dns === 3);
  console.log("\n条目", out.length, "| 状态码分布", JSON.stringify(dist));
  console.log("DNS 不存在（须剔除）", nx.length, ":", nx.map(r => r.dm).join(", ") || "无");
  console.log("有 title", out.filter(r => r.title).length);
})();
