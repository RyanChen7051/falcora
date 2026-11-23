/* 名录刷新水位线守卫 —— 在 build_real_companies.js 之前运行，防止残缺 verify 数据写坏正式名录。
   用法：node scripts/guard_roster_refresh.js
   退出码 0 = 通过，可以 build；非 0 = 拒绝，build 不得运行。

   背景（2026-11-20 实跑验证）：verify-out.json 曾只有 249 条，而正式名录 398 条。
   直接 build 会把 149 条无复核记录的条目清空（reach=0、title 丢失），
   条目数仍是 398、表面正常，实质退化。本守卫用三道闸门挡住这种情况：
     ① 覆盖率：verify 覆盖的域名数 / 正式名录域名数 >= 0.95
     ② 产出条数：模拟 build 后的条数 >= 基线 * 0.95
     ③ 可达比例：模拟 build 后 reach>0 的比例 >= 基线 * 0.90
        注意：不用 title 数做闸门 —— 403/429 反爬照收、无响应≠站点死，
        这些正常损耗会让 title 下降但数据仍有效。真正的损坏信号是「大面积 reach=0」
        （本机断网全超时），所以用 reach>0 比例判定网络是否整体可用。title 数只输出留档。
   只做检查、不写任何文件。 */
const fs = require("fs");
const path = require("path");
const DIR = path.join(__dirname, "..");
const DATA = path.join(DIR, "data-real-companies.js");
const VERIFY = path.join(DIR, "verify-out.json");
const pickNeed = require("./fam_need").pickNeed;

const COVER_MIN = 0.95;
const COUNT_MIN = 0.95;

global.window = {};
require(DATA);
const REAL = window.FAL_REAL.slice();
const V = JSON.parse(fs.readFileSync(VERIFY, "utf8"));

const baseline = {
  count: REAL.length,
  title: REAL.filter(r => r.title).length,
  reachable: REAL.filter(r => Number(r.reach) > 0).length
};
const reachableRateMin = 0.90;
const vDm = new Set(V.map(v => v.dm));
const covered = REAL.filter(r => vDm.has(r.dm)).length;
const coverRate = REAL.length ? covered / REAL.length : 0;

console.log("基线: 条数", baseline.count, "| 有 title", baseline.title, "| 可达", baseline.reachable);
console.log("verify: 条数", V.length, "| 覆盖正式名录域名", covered + "/" + REAL.length, "=", (coverRate * 100).toFixed(1) + "%");

let pass = true;
function gate(ok, msg) { console.log((ok ? "✅ " : "❌ ") + msg); if (!ok) pass = false; }

gate(coverRate >= COVER_MIN, `① 覆盖率 >= ${(COVER_MIN * 100).toFixed(0)}%（实际 ${(coverRate * 100).toFixed(1)}%）`);

/* 模拟 build 的产出（与 build_real_companies.js 同逻辑），不写盘 */
const DM_FIX = { "KITE OPTICS": "kiteoptics.com" };
const DROP = ["Direct Action", "TEKTON"];
const MANUAL = {
  "KITE OPTICS": { reach: 200, url: "https://kiteoptics.com/en/", title: "KITE OPTICS — Home of Belgian innovative optics" }
};
const byDm = {};
V.forEach(v => { byDm[v.dm] = v; });
const sim = [];
REAL.forEach(r => {
  if (DROP.indexOf(r.nm) !== -1) return;
  const dm = DM_FIX[r.nm] || r.dm;
  const v = byDm[r.dm] || byDm[dm] || {};
  if (v.dns !== undefined && v.dns !== 0) return;
  let reach = Number(v.reach) || 0;
  let url = v.url || ("https://" + dm);
  let title = v.title || "";
  if (dm !== r.dm) { reach = 0; url = "https://" + dm; title = ""; }
  const m = MANUAL[r.nm];
  if (m) { reach = m.reach; url = m.url; title = m.title; }
  sim.push({ nm: r.nm, reach, title });
});
const simTitle = sim.filter(r => r.title).length;
const simReachable = sim.filter(r => Number(r.reach) > 0).length;
const simReachRate = sim.length ? simReachable / sim.length : 0;
const baselineReachRate = baseline.count ? baseline.reachable / baseline.count : 0;
console.log(`模拟 build 产出: 条数 ${sim.length} | 有 title ${simTitle} | 可达 ${simReachable}/${sim.length} = ${(simReachRate * 100).toFixed(1)}%`);
gate(sim.length >= baseline.count * COUNT_MIN, `② 产出条数 >= 基线 ${(COUNT_MIN * 100).toFixed(0)}%（${sim.length} >= ${Math.ceil(baseline.count * COUNT_MIN)}）`);
gate(simReachRate >= baselineReachRate * reachableRateMin,
  `③ 可达比例 >= 基线 ${(reachableRateMin * 100).toFixed(0)}%（${(simReachRate * 100).toFixed(1)}% >= ${(baselineReachRate * reachableRateMin * 100).toFixed(1)}%）`);
console.log(`ℹ️ 有 title ${simTitle}（基线 ${baseline.title}，403/反爬导致的下降属正常，不作拒绝条件）`);

if (!pass) {
  console.error("\n⛔ 水位线未通过，禁止 build。请先跑完整 verify 覆盖全部名录，再重试。");
  process.exit(1);
}
console.log("\n✅ 三道闸门全过，可以安全 build。");
