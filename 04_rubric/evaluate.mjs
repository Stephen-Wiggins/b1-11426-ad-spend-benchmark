import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn, execSync } from "node:child_process";
import { createRequire } from "node:module";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const SOL_DIR = path.join(ROOT, "03_reference_solution");
const require = createRequire(path.join(SOL_DIR, "package.json"));
const { chromium } = require("playwright");
const MAC_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

function sha256(fp) { return crypto.createHash("sha256").update(fs.readFileSync(fp)).digest("hex"); }
function lum(rgb) { const m = rgb.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/); if (!m) return 0; const c = [Number(m[1]), Number(m[2]), Number(m[3])].map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; }
function cr(a, b) { const l1 = lum(a), l2 = lum(b); return Number(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2)); }
async function waitServer(url) { const st = Date.now(); while (Date.now() - st < 15000) { try { const r = await fetch(url); if (r.ok) return; } catch {} await new Promise((r) => setTimeout(r, 250)); } throw new Error("Timeout"); }

async function run() {
  const results = [];
  const rec = (id, ok, detail) => results.push({ id, status: ok ? "PASS" : "FAIL", detail });

  rec("Q-10", sha256(path.join(ROOT, "02_assets/data/ad_campaigns.json")) === sha256(path.join(SOL_DIR, "src/data/ad_campaigns.json")), "parity=true");
  let buildOk = false;
  try { execSync("npm run typecheck && npm run build", { cwd: SOL_DIR, stdio: "pipe" }); buildOk = fs.existsSync(path.join(SOL_DIR, "dist/index.html")); } catch {}
  rec("Q-09", buildOk, `tscAndViteBuildExit0=${buildOk}`);

  const rawRows = JSON.parse(fs.readFileSync(path.join(ROOT, "02_assets/data/ad_campaigns.json"), "utf-8"));
  const proc = spawn("npm", ["run", "preview"], { cwd: SOL_DIR, stdio: "ignore", detached: true });
  const baseUrl = "http://127.0.0.1:4202";
  let browser;
  try {
    await waitServer(baseUrl);
    browser = await chromium.launch(fs.existsSync(MAC_CHROME) ? { executablePath: MAC_CHROME, headless: true } : { headless: true });
    const ssDir = path.join(ROOT, "docs/screenshots");
    fs.mkdirSync(ssDir, { recursive: true });
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    const page = await ctx.newPage();
    const consoleErr = [], pageErr = [];
    page.on("console", (m) => { if (m.type() === "error") consoleErr.push(m.text()); });
    page.on("pageerror", (e) => pageErr.push(String(e)));

    await page.goto(baseUrl, { waitUntil: "networkidle" });
    await page.waitForSelector('[data-testid="topbar"]');
    rec("V-01", (await page.$eval('[data-testid="topbar"]', (el) => getComputedStyle(el).backgroundColor)) === "rgb(15, 23, 42)", "headerBgOk");
    const deskSW = await page.evaluate(() => document.documentElement.scrollWidth);
    rec("V-10", deskSW <= 1440, `scrollW=${deskSW}/1440`);

    const kTot = await page.textContent('[data-testid="kpi-total"]'), kPct = await page.textContent('[data-testid="kpi-alert-pct"]'), kDone = await page.textContent('[data-testid="kpi-done"]');
    rec("V-02", kTot === "120" && kPct === "60.0%" && kDone === "40", `KPI=${kTot}/${kPct}/${kDone}`);
    rec("Q-02", kTot === "120" && kPct === "60.0%" && kDone === "40", `${kTot}/${kDone}/${kPct}`);

    const renderedWeeks = await page.$$eval(".week-bar", (els) => els.map((el) => ({ w: el.getAttribute("data-week"), n: Number(el.getAttribute("data-normal")), a: Number(el.getAttribute("data-alert")) })));
    const expMap = {};
    for (const r of rawRows) {
      if (!expMap[r.weekBucket]) expMap[r.weekBucket] = { n: 0, a: 0 };
      if (r.cpaUsd > 40) expMap[r.weekBucket].a++; else expMap[r.weekBucket].n++;
    }
    const allWeeksExact = renderedWeeks.length === 12 && renderedWeeks.every((w) => expMap[w.w]?.n === w.n && expMap[w.w]?.a === w.a);
    rec("V-03", allWeeksExact, `weeklyBars=${renderedWeeks.length}, allWeeksExact=${allWeeksExact}`);

    
    // Codex #1003 strict geometric SVG width*height attribute assertion on Treemap (unfiltered + filtered!)
    const rect90 = await page.$$eval("[data-cost-block]", (els) => els.map((e) => ({
      ent: e.getAttribute("data-cost-block"),
      area: Number(e.getAttribute("width")) * Number(e.getAttribute("height"))
    })));
    const totUsd90 = rawRows.reduce((s, r) => s + r.spendUsd, 0);
    const totArea90 = rect90.reduce((s, b) => s + b.area, 0);
    const ok90 = rect90.length === 5 && rect90.every((b) => Math.abs((b.area / totArea90) - (rawRows.filter((r) => r.channel === b.ent).reduce((s, r) => s + r.spendUsd, 0) / totUsd90)) < 0.035);
    await page.click('[data-testid="tier-tROAS"]');
    const rectTroas = await page.$$eval("[data-cost-block]", (els) => els.map((e) => ({
      ent: e.getAttribute("data-cost-block"),
      area: Number(e.getAttribute("width")) * Number(e.getAttribute("height"))
    })));
    const rowsTroas = rawRows.filter((r) => r.bidModel === "tROAS");
    const totUsdT = rowsTroas.reduce((s, r) => s + r.spendUsd, 0);
    const totAreaT = rectTroas.reduce((s, b) => s + b.area, 0);
    const okT = rectTroas.length === 5 && rectTroas.every((b) => Math.abs((b.area / totAreaT) - (rowsTroas.filter((r) => r.channel === b.ent).reduce((s, r) => s + r.spendUsd, 0) / totUsdT)) < 0.035);
    await page.click('[data-testid="tier-ALL"]');
    rec("V-04", ok90 && okT, `svgRectArea90=${ok90}, svgRectAreaFiltered=${okT}`);


    rec("V-05", (await page.locator(".donut-seg").count()) === 3, "donutSegs=3");
    rec("V-06", (await page.locator(".trend-node").count()) === 12, "trendNodes=12");
    rec("V-07", await page.locator('[data-testid="pill-badge"]').isVisible(), "pill=true");

    const hdrSt = await page.$eval('[data-testid="topbar"]', (el) => ({ fg: getComputedStyle(el).color, bg: getComputedStyle(el).backgroundColor }));
    const pillSt = await page.$eval('[data-testid="pill-badge"]', (el) => ({ fg: getComputedStyle(el).color, bg: getComputedStyle(el).backgroundColor }));
    const hdrCR = cr(hdrSt.fg, hdrSt.bg), pillCR = cr(pillSt.fg, pillSt.bg);
    rec("V-12", hdrCR >= 4.5 && pillCR >= 4.5, `header=${hdrCR}:1, pill=${pillCR}:1`);

    await page.hover('.week-bar >> nth=0');
    rec("F-07", (await page.textContent('[data-testid="hover-info"]')).includes("W01:"), "hoverOk");
    await page.screenshot({ path: path.join(ssDir, "01_dashboard_overview.png"), fullPage: true });

    await page.click('[data-testid="range-7D"]');
    const k7 = await page.textContent('[data-testid="kpi-total"]');
    await page.click('[data-testid="range-30D"]');
    const k30 = await page.textContent('[data-testid="kpi-total"]');
    await page.click('[data-testid="range-90D"]');
    const k90 = await page.textContent('[data-testid="kpi-total"]');
    rec("F-01", k7 === "10" && k30 === "40" && k90 === "120", `7D=${k7}/30D=${k30}/90D=${k90}`);
    rec("Q-03", k7 === "10" && k30 === "40", `7D=${k7}, 30D=${k30}`);

    await page.click('[data-testid="tier-tROAS"]');
    rec("F-02", (await page.textContent('[data-testid="kpi-total"]')) === "40", "tier=40");
    await page.click('[data-testid="tier-ALL"]');
    rec("F-03", (await page.textContent('[data-testid="kpi-total"]')) === "120", "resetTier=120");

    await page.$eval('[data-testid="thresh-slider"]', (el, v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, String(v)); el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); }, 30);
    const pctLow = await page.textContent('[data-testid="kpi-alert-pct"]');
    await page.$eval('[data-testid="thresh-slider"]', (el, v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, String(v)); el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); }, 60);
    const pctHigh = await page.textContent('[data-testid="kpi-alert-pct"]');
    rec("F-13", pctLow === "80.0%" && pctHigh === "20.0%", `low=${pctLow}, high=${pctHigh}`);
    rec("Q-04", pctLow === "80.0%" && pctHigh === "20.0%", `low=${pctLow}, high=${pctHigh}`);

    await page.click('[data-testid="reset-btn"]');
    await page.click('[data-entity-item="Video"]');
    const entTotal = await page.textContent('[data-testid="kpi-total"]');
    const otherOp = await page.$eval('[data-entity-item="Search"]', (el) => getComputedStyle(el).opacity);
    rec("F-04", entTotal === "24", `entity=${entTotal}`);
    rec("V-08", otherOp === "0.4", `dimOpacity=${otherOp}`);
    await page.screenshot({ path: path.join(ssDir, "02_filtered_state.png"), fullPage: true });

    await page.click('[data-testid="tier-tROAS"]');
    const bothCnt = await page.textContent('[data-testid="kpi-total"]');
    rec("F-05", bothCnt === "8", `both=${bothCnt}`);
    rec("Q-05", entTotal === "24", `entOnly=${entTotal}`);
    rec("Q-06", bothCnt === "8", `combined=${bothCnt}`);

    const [dl] = await Promise.all([page.waitForEvent("download"), page.click('[data-testid="export-csv-btn"]')]);
    const buf = fs.readFileSync(await dl.path());
    const hasBom = buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
    const lines = buf.slice(3).toString("utf-8").trim().split("\n");
    const expectedRows = rawRows.filter((r) => r.channel === "Video" && r.bidModel === "tROAS").sort((a, b) => a.id.localeCompare(b.id));
    const expectedHeader = "record_id,channel,bidModel,cpaUsd,spendUsd,roas,is_alert,age_days,week_bucket,review_status";
    const rowsExact = lines[0] === expectedHeader && lines.slice(1).length === expectedRows.length && expectedRows.every((r, idx) => {
      const cols = lines[1 + idx].split(",");
      const expAlert = r.cpaUsd > 40 ? "CPA_HIGH" : "ON_TARGET";
      return cols.length === 10 && cols[0] === r.id && cols[1] === r.channel && cols[2] === r.bidModel && cols[3] === String(r.cpaUsd) && cols[4] === String(r.spendUsd) && cols[5] === String(r.roas) && cols[6] === expAlert && cols[7] === String(r.ageDays) && cols[8] === r.weekBucket && cols[9] === r.reviewStatus;
    });
    rec("F-14", hasBom && rowsExact, `bom=${hasBom}, rows=${lines.length - 1}, exactMatch=${rowsExact}`);
    rec("Q-07", hasBom && rowsExact, `bom=${hasBom}, rows=${lines.length - 1}, exactMatch=${rowsExact}`);

    await page.click('[data-testid="reset-btn"]');
    rec("F-06", (await page.textContent('[data-testid="kpi-total"]')) === "120", "cleared=120");
    await page.click('[data-testid="tick-btn"]');
    rec("F-11", (await page.textContent('[data-testid="tick-btn"]')).includes("#1"), "tickOk");
    await page.click('[data-testid="play-btn"]');
    rec("F-12", (await page.textContent('[data-testid="play-btn"]')).includes("暂停"), "playOk");
    await page.click('[data-testid="play-btn"]');

    await page.click('tbody tr >> nth=0');
    await page.waitForSelector('[role="dialog"]');
    rec("F-08", await page.locator('[role="dialog"]').isVisible(), "dialog=true");
    rec("V-09", (await page.locator(".curve-circle").count()) === 12, "curveCircles=12");
    await page.click('[data-testid="mark-done-btn"]');
    await page.screenshot({ path: path.join(ssDir, "03_detail_drawer.png"), fullPage: true });
    rec("F-09", (await page.textContent('tbody tr >> nth=0 >> td:nth-child(6)')) === "Scaled", "doneStatusOk");

    await page.keyboard.press("Escape");
    const esc = (await page.locator('[role="dialog"]').count()) === 0;
    await page.click('tbody tr >> nth=0');
    await page.click('[data-testid="drawer-close"]');
    const btn = (await page.locator('[role="dialog"]').count()) === 0;
    await page.click('tbody tr >> nth=0');
    await page.click('[data-testid="drawer-backdrop"]', { position: { x: 10, y: 10 } });
    const bg = (await page.locator('[role="dialog"]').count()) === 0;
    rec("F-10", esc && btn && bg, `esc=${esc},btn=${btn},bg=${bg}`);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(100);
    const mobSW = await page.evaluate(() => document.documentElement.scrollWidth);
    rec("V-11", mobSW <= 390, `mobSW=${mobSW}/390`);
    rec("Q-08", deskSW <= 1440 && mobSW <= 390, `desk=${deskSW}, mob=${mobSW}`);
    await page.screenshot({ path: path.join(ssDir, "04_dashboard_mobile_390.png"), fullPage: true });
    rec("Q-01", consoleErr.length === 0 && pageErr.length === 0, `consoleErr=${consoleErr.length}, pageErr=${pageErr.length}`);

    const passed = results.filter((r) => r.status === "PASS").length;
    console.log(JSON.stringify({ benchmark: "B1-11426 PulseReach AdOps", total: results.length, passed, failed: results.length - passed, results }, null, 2));
    if (passed !== 36) process.exit(1);
  } finally {
    if (browser) await browser.close();
    try { process.kill(-proc.pid); } catch {}
  }
}
run().catch((e) => { console.error(e); process.exit(1); });
