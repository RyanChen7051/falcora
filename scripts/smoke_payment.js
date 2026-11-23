/* Smoke test for the 2026-11-23 FALCORA B2B payment.html.
   Usage: node scripts/smoke_payment.js local | online
   Guards: indexability, canonical/hreflang self, Article+FAQPage JSON-LD verbatim,
           reference pricing flagged as hypothesis, manual-only payment methods,
           unified contacts, inbound links, and sitemap untouched at 9 loc. */
const fs = require('fs');
const path = require('path');
const https = require('https');
const R = path.resolve(__dirname, '..');
const MODE = (process.argv[2] || 'local').toLowerCase();
const BASE = 'https://ryanchen7051.github.io/falcora/';
const PAGE = 'payment.html';
const ALL = [PAGE, 'try.html', 'free-preview-faq.html', 'sitemap.xml', 'robots.txt', 'assets/content-pages.css'];

const P = [];
function chk(ok, name, extra) {
  P.push(!!ok);
  console.log((ok ? '✅ ' : '❌ ') + name + (extra !== undefined ? '  → ' + extra : ''));
}
function fetchOnline(f) {
  return new Promise((resolve, reject) => {
    const req = https.get(BASE + f, { headers: { 'User-Agent': 'FALCORA-smoke/1.0' } }, (res) => {
      let b = ''; res.setEncoding('utf8');
      res.on('data', (c) => { b += c; });
      res.on('end', () => resolve({ code: res.statusCode, body: b }));
    });
    req.setTimeout(20000, () => req.destroy(new Error('timeout ' + f)));
    req.on('error', reject);
  });
}
function ldBlocks(s) {
  const re = /<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi;
  const out = []; let m;
  while ((m = re.exec(s)) !== null) {
    try { out.push(JSON.parse(m[1].trim())); } catch (e) { out.push(null); }
  }
  return out;
}

(async function main() {
  const doc = {};
  if (MODE === 'local') {
    for (const f of ALL) doc[f] = { code: 200, body: fs.readFileSync(path.join(R, f), 'utf8') };
  } else if (MODE === 'online') {
    for (const f of ALL) doc[f] = await fetchOnline(f);
  } else throw new Error('mode must be local or online');

  console.log('\n=== A. indexable page + canonical/hreflang ===');
  chk(doc[PAGE].code === 200, 'A1 payment.html HTTP 200', doc[PAGE].code);
  const s = doc[PAGE].body;
  const head = s.split('</head>')[0];
  const vis = s.replace(/<script[\s\S]*?<\/script>/g, '');
  chk(!/noindex/i.test(head), 'A2 indexable (no noindex)');
  chk(/<link rel="canonical" href="https:\/\/ryanchen7051\.github\.io\/falcora\/payment\.html"/.test(head), 'A3 canonical self');
  chk(/hreflang="zh-Hans"[^>]+payment\.html/.test(head), 'A4 zh-Hans hreflang self');
  chk(/hreflang="x-default"[^>]+payment\.html/.test(head), 'A5 x-default hreflang self');
  chk(!/hreflang="en"/.test(head), 'A6 no en hreflang (zh-only page)');
  chk(/assets\/content-pages\.css/.test(head), 'A7 shared stylesheet linked');

  console.log('\n=== B. JSON-LD Article + FAQPage verbatim ===');
  const lds = ldBlocks(s);
  chk(lds.length === 2 && lds.every((x) => x !== null), 'B1 both JSON-LD blocks parse', lds.length);
  const art = lds.find((x) => x && x['@type'] === 'Article');
  chk(!!art && art.inLanguage === 'zh-Hans', 'B2 Article zh-Hans');
  const faq = lds.find((x) => x && x['@type'] === 'FAQPage');
  chk(!!faq && faq.mainEntity.length === 5, 'B3 FAQPage has 5 questions', faq ? faq.mainEntity.length : 'missing');
  if (faq) {
    const missQ = faq.mainEntity.filter((q) => !vis.includes(q.name)).map((q) => q.name);
    chk(missQ.length === 0, 'B4 every FAQ question visible verbatim', missQ.length ? missQ.join(' | ') : '5/5');
    const missA = faq.mainEntity.filter((q) => !vis.includes(q.acceptedAnswer.text)).map((q) => q.name);
    chk(missA.length === 0, 'B5 every FAQ answer visible verbatim', missA.length ? missA.join(' | ') : '5/5');
  }
  const fb = (s.match(/<div class="faq">([\s\S]*?)<\/div>/) || ['', ''])[1];
  chk((fb.match(/<h3>/g) || []).length === 5, 'B6 visible FAQ 5 h3', (fb.match(/<h3>/g) || []).length);
  chk((fb.match(/<p>/g) || []).length === 5, 'B7 visible FAQ 5 p', (fb.match(/<p>/g) || []).length);

  console.log('\n=== C. honest pricing + manual-only payment ===');
  chk(/NT\$1,800/.test(s) && /US\$60/.test(s), 'C1 single-pack reference price present');
  chk(/假设|待验证/.test(s) && /以询价回复为准/.test(s), 'C2 price flagged as hypothesis, final quote by inquiry');
  chk(/没有订阅套餐|没有订阅/.test(s), 'C3 no subscription');
  chk(/没有在线支付/.test(s), 'C4 no online pay');
  chk(/没有账号系统|无账号系统/.test(s), 'C5 no account system');
  chk(/银行转账/.test(s) && /iPASS MONEY/.test(s), 'C6 Taiwan bank transfer + iPASS MONEY');
  chk(/微信转账|支付宝转账/.test(s), 'C7 mainland WeChat / Alipay transfer');
  chk(/PayPal/.test(s) && /Wise/.test(s), 'C8 international PayPal / Wise');
  chk(/确认订单后私信提供/.test(s), 'C9 account only via private message after order');
  chk(!/paypal\.me\//i.test(s), 'C10 no concrete PayPal.Me link (not registered yet)');
  chk(/按次交付/.test(s), 'C11 per-delivery stated');
  chk(/三态|查到 \/ 查到但无值 \/ 查不到/.test(s), 'C12 three-state stated');
  chk(/供货方 ≠ 采购方/.test(s), 'C13 supplier vs buyer boundary');
  chk(!/「无风险」/.test(vis.replace(/绝不输出|不输出/g, '')) || /绝不输出「无风险」/.test(vis), 'C14 no-risk only as disclaimer');

  console.log('\n=== D. unified contacts ===');
  chk(s.indexOf('https://wa.me/886982310045') >= 0, 'D1 WhatsApp deeplink');
  chk(/\+886 982310045/.test(s) && /Ryan Chen/.test(s), 'D2 WhatsApp number + name');
  chk(/mailto:3531885069@qq\.com/.test(s) && /mailto:pccnsysu@gmail\.com/.test(s), 'D3 both mailto links');
  chk(s.indexOf('3531885069@qq.com') >= 0 && s.indexOf('pccnsysu@gmail.com') >= 0, 'D4 both emails as text');
  chk(/pccnsysu/.test(s) && /Ryanpcc/.test(s), 'D5 LINE / WeChat IDs');
  chk(/FALCORA 我方联系方式/.test(s), 'D6 contact disclaimer present');

  console.log('\n=== E. inbound links + sitemap untouched ===');
  chk(/href="payment\.html"/.test(doc['try.html'].body), 'E1 try.html links payment.html');
  chk(/href="payment\.html"/.test(doc['free-preview-faq.html'].body), 'E2 FAQ page links payment.html');
  const sm = doc['sitemap.xml'].body;
  const locs = [...sm.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim());
  chk(locs.length === 9, 'E3 sitemap still 9 loc (payment page NOT pushed)', locs.length);
  chk(!locs.some((u) => /payment\.html/.test(u)), 'E4 payment.html not in sitemap');
  chk(!/Disallow:\s*\/payment/.test(doc['robots.txt'].body), 'E5 robots does not block payment.html');

  const pass = P.filter(Boolean).length;
  console.log('\n' + pass + ' / ' + P.length + (pass === P.length ? '  ALL GREEN' : '  *** FAILED ***'));
  if (pass !== P.length) process.exitCode = 1;
})().catch((e) => { console.error('SMOKE CRASH: ' + e.message); process.exitCode = 1; });
