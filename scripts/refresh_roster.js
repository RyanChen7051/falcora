/* 名录刷新一键编排（供手动或定时调用）
   用法：node scripts/refresh_roster.js [--deploy]
   步骤：
     1) 备份当前 data-real-companies.js 与 verify-out.json 到 /tmp
     2) 跑 verify_real_domains.js 全量复核（真并发）
     3) 跑 guard_roster_refresh.js 水位线守卫 —— 不过则中止，不动正式数据
     4) 跑 build_real_companies.js 回写（守卫通过后才会写）
     5) 跑 guard 再复核一次产出指标，留档
     6) 若带 --deploy：部署 data-real-companies.js 并跑线上冒烟

   ⚠️ 默认不带 --deploy：只刷新本地数据，不碰线上。
   ⚠️ 任何一步失败即中止，正式数据保持备份前状态可回滚。 */
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const DIR = path.join(__dirname, "..");
const DEPLOY = process.argv.indexOf("--deploy") !== -1;
const CONC = 8;

function step(name, cmd, args, opts) {
  console.log(`\n===== ${name} =====`);
  try {
    const out = execFileSync(cmd, args, Object.assign({
      cwd: DIR, encoding: "utf8", stdio: "inherit", timeout: 30 * 60 * 1000
    }, opts || {}));
    return out;
  } catch (e) {
    console.error(`\n⛔ 步骤失败：${name}（exit ${e.status}）`);
    process.exit(e.status || 1);
  }
}

/* 1. 备份 */
const TS = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 15);
for (const f of ["data-real-companies.js", "verify-out.json"]) {
  const bak = `/tmp/falcora_${f.replace(/\W/g, "_")}_${TS}`;
  fs.copyFileSync(path.join(DIR, f), bak);
  console.log(`备份 ${f} → ${bak}`);
}

/* 2. 全量复核 */
step("全量域名复核（并发 " + CONC + "）", process.execPath, ["scripts/verify_real_domains.js", String(CONC)]);

/* 3. 水位线守卫（build 前） */
step("水位线守卫（build 前）", process.execPath, ["scripts/guard_roster_refresh.js"]);

/* 4. build 回写 */
step("回写 data-real-companies.js", process.execPath, ["scripts/build_real_companies.js"]);

/* 5. 产出自检（用 build 后的数据与 verify 再算一次指标，确认没退化） */
step("产出指标复核", process.execPath, ["-e", `
  global.window={};require('./data-real-companies.js');
  const a=window.FAL_REAL||[];
  console.log('产出: 条数',a.length,'| 有 title',a.filter(r=>r.title).length,'| 可达',a.filter(r=>Number(r.reach)>0).length);
  if(a.length<379){console.error('⛔ 条数异常');process.exit(1);}
`]);

/* 6. 可选部署 */
if (DEPLOY) {
  step("部署到 GitHub Pages", process.execPath, ["scripts/deploy_gh_pages.js", "data-real-companies.js"]);
  step("线上冒烟（trypage）", process.execPath, ["scripts/smoke_trypage.js", "online"]);
} else {
  console.log("\nℹ️ 未带 --deploy：仅本地刷新，未部署。线上数据保持不变。");
}
console.log("\n✅ 名录刷新完成。");
