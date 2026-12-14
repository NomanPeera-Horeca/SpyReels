// Isolated rrweb reconstruction. Replay content is untrusted:
// - the replay iframe is sandboxed by rrweb (no scripts run from the recording)
// - every network request from the page is aborted (no assets, no credentials)
// - no cookies, storage or tokens exist in this browser context.
// Usage: node reconstruct.cjs <events.json from decode.py> <outDir> [sampleSeconds]
const { chromium } = require('playwright');
const fs = require('fs'); const path = require('path');
const [,, eventsPath, outDir, sampleSec = '5'] = process.argv;
const all = JSON.parse(fs.readFileSync(eventsPath, 'utf8'));
const rrwebJs = fs.readFileSync(path.join(__dirname, 'node_modules/@posthog/rrweb/dist/rrweb.umd.min.cjs'), 'utf8');
const rrwebCss = fs.readFileSync(path.join(__dirname, 'node_modules/@posthog/rrweb/dist/style.min.css'), 'utf8');
fs.mkdirSync(outDir, { recursive: true });
const T0 = Math.min(...Object.values(all).map(e => e[0].timestamp));
const fmt = ms => { const s = (ms - T0) / 1000; return `${String(Math.floor(s / 60)).padStart(2, '0')}m${(s % 60).toFixed(1).padStart(4, '0')}s`; };

function keyMoments(evs) {
  const start = evs[0].timestamp, end = evs[evs.length - 1].timestamp;
  const m = new Map(); const add = (ts, why) => { const k = Math.round(ts / 100) * 100; if (ts >= start && ts <= end && !m.has(k)) m.set(k, why); };
  for (let ts = start; ts <= end; ts += Number(sampleSec) * 1000) add(ts, 'sample');
  for (const e of evs) {
    if (e.type === 4 || e.type === 2) add(e.timestamp + 800, 'page');
    if (e.type === 3 && e.data.source === 2 && e.data.type === 2) { add(e.timestamp - 50, 'before-tap'); add(e.timestamp + 700, 'after-tap'); }
    if (e.type === 3 && e.data.source === 4) add(e.timestamp + 300, 'resize');
    if (e.type === 5 && /offline|online|hidden|visible|\$pageview/.test(e.data.tag)) add(e.timestamp + 200, e.data.tag.replace(/[^a-z]/gi, ''));
    if (e.type === 6 && e.data.plugin === 'rrweb/console@1' && e.data.payload.level === 'error') add(e.timestamp + 300, 'console-error');
  }
  add(end, 'end');
  return [...m.entries()].sort((a, b) => a[0] - b[0]);
}

(async () => {
  const browser = await chromium.launch();
  const index = [];
  for (const [win, evs] of Object.entries(all)) {
    const meta = evs.find(e => e.type === 4);
    const w = meta?.data.width || 360, h = meta?.data.height || 714;
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, javaScriptEnabled: true, offline: false });
    await ctx.route('**/*', r => r.request().url().startsWith('data:') ? r.continue() : r.abort());
    const page = await ctx.newPage();
    const blocked = new Set(); page.on('requestfailed', r => blocked.add(new URL(r.url()).host + new URL(r.url()).pathname.replace(/[^/]+$/, '…')));
    await page.setContent(`<!doctype html><html><head><style>${rrwebCss} html,body{margin:0;background:#fff} .replayer-wrapper{transform:none!important} .replayer-mouse{display:block}</style></head><body><div id="r"></div><script>${rrwebJs}</script></body></html>`);
    await page.evaluate(events => {
      window.__r = new rrweb.Replayer(events, { root: document.getElementById('r'), skipInactive: false, showWarning: false, mouseTail: false, triggerFocus: true, UNSAFE_replayCanvas: false, speed: 1 });
      window.__r.pause(0);
    }, evs);
    const sandbox = await page.$eval('iframe', f => f.getAttribute('sandbox'));
    if (sandbox === null || /allow-scripts/.test(sandbox)) throw new Error(`replay iframe is not script-sandboxed (sandbox=${sandbox}); refusing to replay untrusted content`);
    for (const [ts, why] of keyMoments(evs)) {
      await page.evaluate(off => window.__r.pause(off), ts - evs[0].timestamp);
      await page.waitForTimeout(60);
      const st = await page.evaluate(() => { const f = document.querySelector('iframe'); return { w: f.width, h: f.height, url: (f.contentDocument && f.contentDocument.location.href) }; });
      if (st.w && st.h && (st.w != w || st.h != h)) await page.setViewportSize({ width: +st.w, height: +st.h });
      const file = `${fmt(ts)}_${why}.png`;
      await (await page.$('iframe')).screenshot({ path: path.join(outDir, file) });
      index.push({ window: win, t: fmt(ts), ts, why, file, w: st.w, h: st.h });
    }
    index.push({ window: win, sandbox, blockedAssetHosts: [...blocked].slice(0, 30) });
    await ctx.close();
  }
  fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify(index, null, 1));
  await browser.close();
  console.log('frames', index.filter(i => i.file).length);
})().catch(e => { console.error(e); process.exit(1); });
