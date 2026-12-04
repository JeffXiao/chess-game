// Chess — Playwright harness against the served build.
//
// Run: `npm install` (once, in tests/) then `npm test` from tests/, with
// the repo root served first, e.g. `python3 -m http.server 8901` from the
// repo root and `CHESS_URL=http://127.0.0.1:8901/index.html npm test`.
// The browser binary is Playwright's cached Chromium; override with
// PLAYWRIGHT_CHROMIUM_PATH if yours lives elsewhere.
//
// Every check is a real drive of the served page: clicks, drags and menu
// taps, never a read of the build log. A check that cannot be driven
// (promotion needs a full game to reach the last rank) is covered by the
// state-level smoke test instead and is not claimed here.
//
// Usage note: the harness plays White against the computer, so any check
// that needs a specific Black reply must pick a reply the engine is
// forced (or near-forced) to play — see the Fool's mate check below.
import { chromium } from "playwright-core";
import assert from "node:assert/strict";

const URL = process.env.CHESS_URL || "http://127.0.0.1:8901/index.html";
const CHROMIUM =
  process.env.PLAYWRIGHT_CHROMIUM_PATH ||
  `${process.env.HOME}/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome`;

const results = [];
async function check(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`PASS ${name}`);
  } catch (err) {
    results.push({ name, ok: false, error: String(err?.message || err) });
    console.log(`FAIL ${name}: ${err?.message || err}`);
  }
}

// Square buttons carry data-square; the board renders display order, so
// always address a square by its data-square value, never by position.
const sq = (n) => `.sq[data-square="${n}"]`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function clickSquare(page, n) {
  await page.click(sq(n));
}

async function playMove(page, from, to) {
  await clickSquare(page, from);
  await clickSquare(page, to);
  // The computer replies after its thinking pause; wait until it is
  // White's turn again (the status line says so).
  await page.waitForFunction(
    () => document.getElementById("status")?.textContent?.includes("Your turn"),
    { timeout: 15000 },
  );
}

async function capturedPanelText(page) {
  // Two one-row panels now — the computer's above the Computer bar,
  // yours below the You bar — so combine their text.
  return page.evaluate(() =>
    [...document.querySelectorAll(".captured-panel")]
      .map((el) => el.textContent)
      .join(" "),
  );
}

// A piece of the given colour on a square, e.g. pieceOn(page, 36, "w")
// is the white pawn that just played e2 -> e4.
async function pieceOn(page, square, colour) {
  return page.locator(`${sq(square)} .piece-${colour}`).count();
}

const browser = await chromium.launch({ executablePath: CHROMIUM });
const context = await browser.newContext({ viewport: { width: 900, height: 1000 } });
const page = await context.newPage();
const consoleErrors = [];
const failedRequests = [];
page.on("console", (m) => {
  if (m.type() === "error") consoleErrors.push(m.text());
});
page.on("pageerror", (e) => consoleErrors.push(String(e)));
page.on("requestfailed", (r) => failedRequests.push(r.url()));

await check("page loads with 64 squares and 32 pieces", async () => {
  await page.goto(URL, { waitUntil: "networkidle" });
  assert.equal(await page.title(), "Chess");
  assert.equal(await page.locator(".sq").count(), 64);
  assert.equal(await page.locator(".sq .piece").count(), 32);
  assert.equal(consoleErrors.length, 0, `console errors: ${consoleErrors.join("; ")}`);
  assert.equal(failedRequests.length, 0, `failed requests: ${failedRequests.join("; ")}`);
});

for (const level of ["easy", "medium", "hard", "expert"]) {
  await check(`fresh ${level} game: e4 played, computer replies`, async () => {
    await page.click(`.level-btn[data-level="${level}"]`);
    await page.click("#newBtn");
    await playMove(page, 52, 36); // e2 -> e4
    // The pawn landed on e4 and the computer replied (32 pieces
    // still on the board — no capture yet).
    assert.equal(await pieceOn(page, 36, "w"), 1);
    assert.equal(await page.locator(".sq .piece").count(), 32);
  });
}

await check("hint shows a White move, never the computer's", async () => {
  await page.click("#newBtn");
  await page.click("#hintBtn");
  await sleep(500);
  const sub = await page.textContent("#statusSub");
  assert.match(sub, /Hint/);
  // The hint highlight marks two squares (from and to) of a White piece.
  assert.ok((await page.locator(".sq.hintmark").count()) >= 1);
  assert.ok((await page.locator(".sq.hintmark .piece-w").count()) >= 1);
});

await check("undo takes back the full round", async () => {
  await page.click("#newBtn");
  await playMove(page, 52, 36); // e4
  assert.equal(await pieceOn(page, 36, "w"), 1);
  await page.click("#undoBtn");
  assert.equal(await pieceOn(page, 52, "w"), 1); // pawn back on e2
  assert.equal(await page.locator(".sq .piece").count(), 32);
  assert.match(await capturedPanelText(page), /None yet/);
});

await check("drag e2 pawn to e4 moves it", async () => {
  await page.click("#newBtn");
  const from = await page.locator(sq(52)).boundingBox();
  const to = await page.locator(sq(36)).boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
  await page.mouse.up();
  await page.waitForFunction(
    () => document.getElementById("status")?.textContent?.includes("Your turn"),
    { timeout: 15000 },
  );
  assert.equal(await pieceOn(page, 36, "w"), 1);
});

await check("reset asks first; No leaves the game, Yes restarts it", async () => {
  await page.click("#newBtn");
  await playMove(page, 52, 36); // e4
  await page.click("#resetBtn");
  assert.ok(await page.locator("#resetOverlay.open").count());
  await page.click("#resetNoBtn");
  assert.equal(await pieceOn(page, 36, "w"), 1); // untouched
  await page.click("#resetBtn");
  await page.click("#resetYesBtn");
  assert.equal(await pieceOn(page, 52, "w"), 1); // pawn back on e2
  assert.equal(await page.locator(".sq .piece").count(), 32);
  assert.match(await capturedPanelText(page), /None yet/);
});

await check("language switch translates the whole game and back", async () => {
  await page.click("#langBtn");
  await page.click('#langMenu button[data-lang="zh"]');
  // The heading keeps its ♞ glyph; only the words translate.
  assert.match(await page.textContent("h1"), /国际象棋/);
  assert.match(await page.textContent("#status"), /轮到你走棋/);
  await page.click("#langBtn");
  await page.click('#langMenu button[data-lang="en"]');
  assert.match(await page.textContent("h1"), /Chess/);
});

await check("no 3D view button: board stays flat 2D", async () => {
  // The 3D toggle was removed (Dec 4, 2026) — the button must be
  // gone and the board must never carry the tilted-board class.
  assert.equal(await page.locator("#viewBtn").count(), 0);
  assert.equal(await page.locator(".board.view-3d").count(), 0);
  assert.equal(await page.locator(".board-frame.view-3d").count(), 0);
});

await check("no intro line under the title, in either language", async () => {
  // The intro line was removed (Dec 4, 2026) — the paragraph must be
  // gone and the language switch must not bring it back.
  assert.equal(await page.locator(".subtitle").count(), 0);
  const body = await page.textContent("body");
  assert.ok(!body.includes("You play White against the computer"));
  await page.click("#langBtn");
  await page.click('#langMenu button[data-lang="zh"]');
  assert.equal(await page.locator(".subtitle").count(), 0);
  assert.ok(!(await page.textContent("body")).includes("你执白棋对战电脑"));
  await page.click("#langBtn");
  await page.click('#langMenu button[data-lang="en"]');
  assert.equal(await page.locator(".subtitle").count(), 0);
});

await check("captured panel replaces the MOVES tile, in both languages", async () => {
  // The MOVES tile was removed (Dec 4, 2026): no move list element
  // and no "Moves" text anywhere, in either language. In its place
  // the captured-pieces panel shows two rows — what you have taken
  // and what the computer has taken — each with a "None yet"
  // placeholder until its first capture.
  await page.click("#newBtn");
  assert.equal(await page.locator(".moves-details").count(), 0);
  assert.equal(await page.locator("#moves").count(), 0);
  assert.ok(!(await page.textContent("body")).includes("Moves"));
  const panel = await capturedPanelText(page);
  assert.match(panel, /Captured by you/);
  assert.match(panel, /Captured by computer/);
  assert.match(panel, /None yet/);
  // Captured pieces appear in the player bars no more than once:
  // the bars hold name + clock only now.
  assert.equal(await page.locator(".player-bar .captured").count(), 0);
  // Each side's captures sit next to its own side (Dec 4, 2026):
  // the computer's row above the Computer bar, your row below the
  // You bar. Compare the rows' screen positions with the bars'.
  const layout = await page.evaluate(() => {
    const rect = (id) => document.getElementById(id).getBoundingClientRect();
    const bars = [...document.querySelectorAll(".player-bar")];
    return {
      blackTop: rect("capturedByBlack").top,
      barBlackTop: bars[0].getBoundingClientRect().top,
      whiteTop: rect("capturedByWhite").top,
      barWhiteTop: bars[1].getBoundingClientRect().top,
    };
  });
  assert.ok(layout.blackTop < layout.barBlackTop, "computer row above its bar");
  assert.ok(layout.whiteTop > layout.barWhiteTop, "your row below your bar");
  // Both captured panels share the pale tan ground (Dec 4, 2026):
  // #ecdcbd in light mode, so the white pieces read. (Earlier
  // tries — dark wood-brown #54432e, then tan brown #cfa873 —
  // were both too dark.) Check the computed background of each
  // panel, not just one of them.
  const panelBgs = await page.evaluate(() =>
    [...document.querySelectorAll(".captured-panel")].map(
      (el) => getComputedStyle(el).backgroundColor,
    ),
  );
  assert.equal(panelBgs.length, 2);
  for (const bg of panelBgs) assert.equal(bg, "rgb(236, 220, 189)");
  await page.click("#langBtn");
  await page.click('#langMenu button[data-lang="zh"]');
  assert.ok(!(await page.textContent("body")).includes("棋谱"));
  const panelZh = await capturedPanelText(page);
  assert.match(panelZh, /你吃掉的棋子/);
  assert.match(panelZh, /电脑吃掉的棋子/);
  assert.match(panelZh, /还没有/);
  await page.click("#langBtn");
  await page.click('#langMenu button[data-lang="en"]');
  assert.match(await capturedPanelText(page), /Captured by you/);
});

await check("flip board swaps the displayed orientation", async () => {
  const before = await page.locator(".sq").first().getAttribute("aria-label");
  await page.click("#flipBtn");
  const after = await page.locator(".sq").first().getAttribute("aria-label");
  assert.notEqual(after, before);
  await page.click("#flipBtn"); // back to normal for the next check
});

await check("f3 + g4 line stays consistent (mate path is state-tested)", async () => {
  // A scripted mate cannot be driven live: after 1. f3 the computer
  // chooses its own reply, and only e5 (not Nc6, which it played
  // here) opens the queen's diagonal for Qh4#. The checkmate path
  // itself — Fool's mate ending with the banner — is covered by
  // tests/state.test.mjs, which plays both sides move by move.
  await page.click("#newBtn");
  await playMove(page, 53, 45); // f2 -> f3
  await playMove(page, 54, 38); // g2 -> g4
  assert.equal(await pieceOn(page, 45, "w"), 1); // pawn on f3
  assert.equal(await pieceOn(page, 38, "w"), 1); // pawn on g4
  assert.equal(await page.locator("#banner.show").count(), 0);
});

await check("no console errors across the whole run", async () => {
  assert.equal(consoleErrors.length, 0, `console errors: ${consoleErrors.join("; ")}`);
  assert.equal(failedRequests.length, 0, `failed requests: ${failedRequests.join("; ")}`);
});

// Narrow phone: the page must not scroll sideways.
const mob = await context.newPage();
await mob.setViewportSize({ width: 390, height: 844 });
await check("mobile 390px: no horizontal overflow", async () => {
  await mob.goto(URL, { waitUntil: "networkidle" });
  const overflow = await mob.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  assert.equal(overflow, 0, `horizontal overflow: ${overflow}px`);
});
await mob.close();

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\nHarness: ${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
