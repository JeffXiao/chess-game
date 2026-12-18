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
// Usage note: the harness mostly plays White against the
// computer, so any check that needs a specific Black reply must
// pick a reply the engine is forced (or near-forced) to play —
// see the Fool's mate check below. The who-plays-first checks
// also play Black (Computer first): after the computer opens,
// e7 -> e5 is legal whatever White played first.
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

// Restart the game the way the player does: Reset, then Yes in the
// confirmation dialog. (There is no New game button any more.)
async function resetGame(page) {
  await page.click("#resetBtn");
  await page.waitForSelector("#resetOverlay.open", { timeout: 5000 });
  await page.click("#resetYesBtn");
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
// is the white pawn that just played e2 -> e4. Squares hold piece
// <img>s now, so the colour is read from the image file name.
async function pieceOn(page, square, colour) {
  const prefix = colour === "w" ? "white-" : "black-";
  return page.locator(`${sq(square)} img.piece-img[src*="${prefix}"]`).count();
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
  assert.equal(await page.locator(".sq .piece-img").count(), 32);
  assert.equal(consoleErrors.length, 0, `console errors: ${consoleErrors.join("; ")}`);
  assert.equal(failedRequests.length, 0, `failed requests: ${failedRequests.join("; ")}`);
});

await check("no mode selector, share, or new-game button (Dec 9, 2026)", async () => {
  // The game is vs Computer only now: the Dec 7 mode selector,
  // share button and new-game button are all gone — Reset is the
  // restart, and there is no toast element left either.
  assert.equal(await page.locator(".modes").count(), 0);
  assert.equal(await page.locator(".mode-btn").count(), 0);
  assert.equal(await page.locator("#shareBtn").count(), 0);
  assert.equal(await page.locator("#newBtn").count(), 0);
  assert.equal(await page.locator(".toast").count(), 0);
  assert.equal(await page.locator("#toast").count(), 0);
  // The difficulty pills stay: the computer still needs a level.
  assert.equal(await page.locator(".level-btn").count(), 4);
  assert.equal(await page.locator("#levelsRow").count(), 1);
});

await check("pieces are the Cburnett PNG set, measured proportions, 7% baseline", async () => {
  // Every board piece is an <img> from the flat black-and-white
  // Cburnett set (renders of the original vector pieces — the
  // Wikipedia/lichess set, chosen Dec 17, 2026) — 2 kings,
  // 2 queens, 4 bishops, 4 knights, 4 rooks, 16 pawns — no glyph
  // text remains on the board, and every image actually loaded
  // (naturalWidth > 0: no broken piece images).
  const counts = await page.evaluate(() => {
    const out = {};
    for (const img of document.querySelectorAll(".sq .piece-img")) {
      const m = img.getAttribute("src")?.match(/(white|black)-(king|queen|rook|bishop|knight|pawn)-transparent\.png$/);
      if (!m) return { bad: img.getAttribute("src") };
      out[m[2]] = (out[m[2]] || 0) + 1;
      if (!img.complete || img.naturalWidth === 0) out.broken = (out.broken || 0) + 1;
    }
    out.text = [...document.querySelectorAll(".sq .piece")].filter((el) => el.tagName !== "IMG").length;
    return out;
  });
  assert.deepEqual(counts, { king: 2, queen: 2, bishop: 4, knight: 4, rook: 4, pawn: 16, text: 0 });
  // Geometry: the king fills 80% of its square, the queen 1.01×
  // that (80.8%) and the pawn 0.90× (72%) — the Cburnett set's
  // proportions — and every piece stands on the shared
  // baseline 7% of the square up from the bottom edge, with no
  // king trim and no extra lift. Each piece is measured against
  // its own square.
  const geo = await page.evaluate(() => {
    const measure = (img) => {
      const sq = img.closest(".sq").getBoundingClientRect();
      const r = img.getBoundingClientRect();
      return { sqH: sq.height, lift: sq.bottom - r.bottom, h: r.height };
    };
    const king = measure(document.querySelector(".sq img.pc-k"));
    const queen = measure(document.querySelector(".sq img.pc-q"));
    const pawn = measure(document.querySelector(".sq img.pc-p"));
    return { sqH: king.sqH, kingH: king.h, queenH: queen.h, pawnH: pawn.h,
             kingLift: king.lift, queenLift: queen.lift, pawnLift: pawn.lift };
  });
  assert.ok(Math.abs(geo.kingH - 0.80 * geo.sqH) < 2, `king height ${geo.kingH} vs ${0.80 * geo.sqH}`);
  assert.ok(Math.abs(geo.queenH - 0.808 * geo.sqH) < 2, `queen height ${geo.queenH} vs ${0.808 * geo.sqH}`);
  assert.ok(Math.abs(geo.pawnH - 0.72 * geo.sqH) < 2, `pawn height ${geo.pawnH} vs ${0.72 * geo.sqH}`);
  for (const [name, lift] of [["king", geo.kingLift], ["queen", geo.queenLift], ["pawn", geo.pawnLift]]) {
    assert.ok(Math.abs(lift - 0.07 * geo.sqH) < 2, `${name} lift ${lift} vs ${0.07 * geo.sqH}`);
  }
});

await check("legal-move dots sit dead-centre in their squares (Dec 9, 2026)", async () => {
  // Regression: the dot's ::after had no top/left offsets, so it
  // took its static position and the square's align-items:
  // flex-end (pieces stand on the baseline) dropped it to the
  // bottom edge of the square. Select the e2 pawn and measure
  // each dot's centre against its square's centre, from the
  // ::after's computed top/left/transform.
  await page.click(sq(52)); // select the e2 pawn: dots on e3, e4
  assert.equal(await page.locator(".sq.legal").count(), 2);
  const worst = await page.evaluate(() => {
    let max = 0;
    for (const el of document.querySelectorAll(".sq.legal")) {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el, "::after");
      const w = parseFloat(cs.width), h = parseFloat(cs.height);
      const top = parseFloat(cs.top), left = parseFloat(cs.left);
      const m = cs.transform.match(/matrix\([^,]+,[^,]+,[^,]+,[^,]+,\s*([^,]+),\s*([^)]+)\)/);
      const tx = m ? parseFloat(m[1]) : 0, ty = m ? parseFloat(m[2]) : 0;
      const cx = r.left + left + tx + w / 2, cy = r.top + top + ty + h / 2;
      max = Math.max(max, Math.abs(cx - (r.left + r.width / 2)), Math.abs(cy - (r.top + r.height / 2)));
    }
    return max;
  });
  assert.ok(worst < 1.5, `dot centre off by ${worst}px`);
  await page.click(sq(52)); // deselect
});

await check("sound and language buttons use the Cross Math styling", async () => {
  // The sound button holds both speaker SVGs inline and swaps
  // them by aria-pressed; the language button holds the globe
  // inline plus the EN code. Both glyphs are the Cross Math blue.
  assert.equal(await page.locator("#soundBtn").getAttribute("aria-pressed"), "true");
  assert.equal(await page.locator("#soundBtn svg.icon-sound-on").count(), 1);
  assert.equal(await page.locator("#soundBtn svg.icon-sound-off").count(), 1);
  assert.equal(await page.locator("#soundBtn svg use").count(), 0);
  const soundColor = await page.evaluate(() => getComputedStyle(document.getElementById("soundBtn")).color);
  assert.equal(soundColor, "rgb(51, 85, 196)"); // --sort-ink #3355c4
  const vis = async (sel) => page.evaluate((s) => getComputedStyle(document.querySelector(s)).display, sel);
  assert.equal(await vis("#soundBtn .icon-sound-on"), "block");
  assert.equal(await vis("#soundBtn .icon-sound-off"), "none");
  await page.click("#soundBtn"); // mute
  assert.equal(await page.locator("#soundBtn").getAttribute("aria-pressed"), "false");
  assert.equal(await vis("#soundBtn .icon-sound-on"), "none");
  assert.equal(await vis("#soundBtn .icon-sound-off"), "block");
  await page.click("#soundBtn"); // sound back on for the other checks
  assert.equal(await page.locator("#soundBtn").getAttribute("aria-pressed"), "true");
  assert.equal(await page.locator("#langBtn svg use").count(), 0);
  assert.equal(await page.locator("#langBtn .lang-code").count(), 1);
  assert.equal(await page.textContent("#langCode"), "EN");
  const langColor = await page.evaluate(() => getComputedStyle(document.getElementById("langBtn")).color);
  assert.equal(langColor, "rgb(51, 85, 196)");
});

await check("captured trays start with a None yet placeholder inside the tray", async () => {
  // The "None yet" placeholder is a span inside each tray (not a
  // separate element beside it), and each row's label carries a
  // small piece image.
  for (const tray of ["#capturedByWhite", "#capturedByBlack"]) {
    assert.equal(await page.locator(`${tray} .cap-none`).count(), 1);
    assert.match(await page.textContent(`${tray} .cap-none`), /None yet/);
    assert.equal(await page.locator(`${tray} .piece-img`).count(), 0);
  }
  assert.equal(await page.locator(".captured-who .label-piece").count(), 2);
  assert.match(await page.textContent("#capturedTopLabel"), /Captured by computer/);
  assert.match(await page.textContent("#capturedBottomLabel"), /Captured by you/);
  assert.match(await page.textContent("#topWhoLabel"), /Computer/);
  assert.match(await page.textContent("#bottomWhoLabel"), /You/);
});

for (const level of ["easy", "medium", "hard", "expert"]) {
  await check(`fresh ${level} game: e4 played, computer replies`, async () => {
    await page.click(`.level-btn[data-level="${level}"]`);
    await resetGame(page);
    await playMove(page, 52, 36); // e2 -> e4
    // The pawn landed on e4 and the computer replied (32 pieces
    // still on the board — no capture yet).
    assert.equal(await pieceOn(page, 36, "w"), 1);
    assert.equal(await page.locator(".sq .piece").count(), 32);
  });
}

await check("hint shows a White move, never the computer's", async () => {
  await resetGame(page);
  await page.click("#hintBtn");
  await sleep(500);
  const sub = await page.textContent("#statusSub");
  assert.match(sub, /Hint/);
  // The hint highlight marks two squares (from and to) of a White piece.
  assert.ok((await page.locator(".sq.hintmark").count()) >= 1);
  assert.ok((await page.locator('.sq.hintmark img.piece-img[src*="white-"]').count()) >= 1);
});

await check("undo takes back the full round", async () => {
  await resetGame(page);
  await playMove(page, 52, 36); // e4
  assert.equal(await pieceOn(page, 36, "w"), 1);
  await page.click("#undoBtn");
  assert.equal(await pieceOn(page, 52, "w"), 1); // pawn back on e2
  assert.equal(await page.locator(".sq .piece").count(), 32);
  assert.match(await capturedPanelText(page), /None yet/);
});

await check("drag e2 pawn to e4 moves it", async () => {
  await resetGame(page);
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
  await resetGame(page);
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
  // The heading keeps its white-knight image; only the words translate.
  assert.equal(await page.locator("h1 img.title-piece").count(), 1);
  assert.ok((await page.locator("h1 img.title-piece").getAttribute("src"))?.includes("white-knight-transparent.png"));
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
  await resetGame(page);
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
  assert.match(panelZh, /尚未吃子/);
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

await check("flip swaps the player bars, captured rows and clocks too (Dec 9, 2026)", async () => {
  // Jeff's bug: the flip button swapped the board but the names
  // stayed put — "Computer" on top, "You" below, even with your
  // (white) pieces on top. The fix moves each side's whole
  // row-set (captured row + bar with name, clock and thinking
  // dot) with the flip, so read the rows in DOM order, top first.
  await resetGame(page);
  const layout = () => page.evaluate(() => {
    const bars = [...document.querySelectorAll(".player-bar")].map((b) => b.textContent);
    const caps = [...document.querySelectorAll(".captured-panel")].map((c) => c.textContent);
    // Which side's clock each bar holds, in DOM order.
    const clocks = [...document.querySelectorAll(".player-bar")].map((b) =>
      b.querySelector("#clockWhite") ? "white" : b.querySelector("#clockBlack") ? "black" : "none");
    return { bars, caps, clocks };
  });
  // Unflipped: Computer on top, You below.
  let l = await layout();
  assert.match(l.bars[0], /Computer/);
  assert.match(l.bars[1], /You/);
  assert.match(l.caps[0], /Captured by computer/);
  assert.match(l.caps[1], /Captured by you/);
  assert.deepEqual(l.clocks, ["black", "white"]);
  // One flip: the rows move with the board — You on top now, and
  // the top-left square is h1, not a1.
  await page.click("#flipBtn");
  assert.ok((await page.locator(".sq").first().getAttribute("aria-label"))?.startsWith("h1"));
  l = await layout();
  assert.match(l.bars[0], /You/);
  assert.match(l.bars[1], /Computer/);
  assert.match(l.caps[0], /Captured by you/);
  assert.match(l.caps[1], /Captured by computer/);
  assert.deepEqual(l.clocks, ["white", "black"]);
  // A language switch while flipped still re-labels by colour,
  // so the moved rows translate in place: 你 on top, 电脑 below.
  await page.click("#langBtn");
  await page.click('#langMenu button[data-lang="zh"]');
  l = await layout();
  assert.match(l.bars[0], /你/);
  assert.match(l.bars[1], /电脑/);
  assert.match(l.caps[0], /你吃掉的棋子/);
  assert.match(l.caps[1], /电脑吃掉的棋子/);
  await page.click("#langBtn");
  await page.click('#langMenu button[data-lang="en"]');
  l = await layout();
  assert.match(l.bars[0], /You/);
  assert.match(l.bars[1], /Computer/);
  // A move while flipped still renders, and the thinking dot
  // rides with the Computer bar (now at the bottom): it lights
  // up there while the computer thinks after e4.
  await clickSquare(page, 52);
  await clickSquare(page, 36); // e2 -> e4
  await page.waitForFunction(
    () => document.getElementById("barBlack")?.classList.contains("thinking"),
    { timeout: 1000 },
  );
  await page.waitForFunction(
    () => document.getElementById("status")?.textContent?.includes("Your turn"),
    { timeout: 15000 },
  );
  assert.equal(await pieceOn(page, 36, "w"), 1);
  assert.equal(await page.locator(".sq .piece").count(), 32);
  l = await layout();
  assert.match(l.bars[0], /You/); // still flipped after the move
  // Flip again: back to the original layout.
  await page.click("#flipBtn");
  l = await layout();
  assert.match(l.bars[0], /Computer/);
  assert.match(l.bars[1], /You/);
  assert.match(l.caps[0], /Captured by computer/);
  assert.match(l.caps[1], /Captured by you/);
  assert.deepEqual(l.clocks, ["black", "white"]);
});

await check("who plays first: switch in the top bar, You first by default", async () => {
  await resetGame(page);
  assert.equal(await page.locator("#firstSwitch").count(), 1);
  assert.equal(await page.locator(".first-btn").count(), 2);
  assert.match(await page.textContent('.first-btn[data-first="you"]'), /You first/);
  assert.match(await page.textContent('.first-btn[data-first="computer"]'), /Computer first/);
  assert.equal(await page.locator('.first-btn[data-first="you"]').getAttribute("aria-pressed"), "true");
  assert.equal(await page.locator('.first-btn[data-first="computer"]').getAttribute("aria-pressed"), "false");
  assert.equal(await page.locator('.first-btn[data-first="you"]').isDisabled(), false);
  assert.equal(await page.locator("#firstSwitch.disabled").count(), 0);
});

await check("who plays first: Computer first flips the board and the computer opens", async () => {
  await resetGame(page);
  await page.click('.first-btn[data-first="computer"]');
  // The switch locks the moment the choice is made, before the
  // computer's opening move lands.
  assert.equal(await page.locator('.first-btn[data-first="you"]').isDisabled(), true);
  assert.equal(await page.locator('.first-btn[data-first="computer"]').isDisabled(), true);
  assert.equal(await page.locator("#firstSwitch.disabled").count(), 1);
  assert.equal(await page.locator('.first-btn[data-first="computer"]').getAttribute("aria-pressed"), "true");
  // The board flips: the top-left square is h1 and your (black)
  // pieces are at the bottom — the bottom bar reads You, the top
  // bar Computer.
  assert.ok((await page.locator(".sq").first().getAttribute("aria-label"))?.startsWith("h1"));
  const bars = await page.evaluate(() => [...document.querySelectorAll(".player-bar")].map((b) => b.textContent));
  assert.match(bars[0], /Computer/);
  assert.match(bars[1], /You/);
  // The thinking dot rides with the computer's bar — now the
  // white bar, at the top — while it opens.
  await page.waitForFunction(
    () => document.getElementById("barWhite")?.classList.contains("thinking"),
    { timeout: 1000 },
  );
  // The computer opens as White: wait for your turn, and one
  // white piece has left the back two ranks.
  await page.waitForFunction(
    () => document.getElementById("status")?.textContent?.includes("Your turn"),
    { timeout: 15000 },
  );
  const whiteBack = await page.evaluate(() => {
    let n = 0;
    for (let s = 48; s < 64; s++) {
      if (document.querySelector(`.sq[data-square="${s}"] img.piece-img[src*="white-"]`)) n++;
    }
    return n;
  });
  assert.equal(whiteBack, 15);
  assert.match(await page.textContent("#statusSub"), /You are Black/);
  // And you can now play a Black move: e7 -> e5. (Assert the pawn
  // landed before the computer replies — the reply could capture
  // it, e.g. dxe5 after 1. d4.)
  await clickSquare(page, 12);
  await clickSquare(page, 28);
  assert.equal(await pieceOn(page, 28, "b"), 1);
  await page.waitForFunction(
    () => document.getElementById("status")?.textContent?.includes("Your turn"),
    { timeout: 15000 },
  );
});

await check("who plays first: switch locks once the game starts", async () => {
  await resetGame(page);
  await playMove(page, 52, 36); // e2 -> e4
  assert.equal(await page.locator('.first-btn[data-first="you"]').isDisabled(), true);
  assert.equal(await page.locator('.first-btn[data-first="computer"]').isDisabled(), true);
  assert.equal(await page.locator("#firstSwitch.disabled").count(), 1);
});

await check("who plays first: Reset re-enables the switch, You first again", async () => {
  // The game above is in progress with the switch locked.
  await resetGame(page);
  assert.equal(await page.locator('.first-btn[data-first="you"]').isDisabled(), false);
  assert.equal(await page.locator('.first-btn[data-first="computer"]').isDisabled(), false);
  assert.equal(await page.locator('.first-btn[data-first="you"]').getAttribute("aria-pressed"), "true");
  assert.equal(await page.locator("#firstSwitch.disabled").count(), 0);
  assert.equal(await page.locator(".sq .piece").count(), 32);
});

await check("who plays first: hint as Black gives a Black move", async () => {
  await resetGame(page);
  await page.click('.first-btn[data-first="computer"]');
  await page.waitForFunction(
    () => document.getElementById("status")?.textContent?.includes("Your turn"),
    { timeout: 15000 },
  );
  await page.click("#hintBtn");
  await sleep(500);
  const sub = await page.textContent("#statusSub");
  assert.match(sub, /Hint/);
  // The hint highlight marks two squares (from and to) of a Black piece.
  assert.ok((await page.locator(".sq.hintmark").count()) >= 1);
  assert.ok((await page.locator('.sq.hintmark img.piece-img[src*="black-"]').count()) >= 1);
});

await check("who plays first: undo as Black takes back the full round", async () => {
  await resetGame(page);
  await page.click('.first-btn[data-first="computer"]');
  await page.waitForFunction(
    () => document.getElementById("status")?.textContent?.includes("Your turn"),
    { timeout: 15000 },
  );
  await clickSquare(page, 12);
  await clickSquare(page, 28); // e7 -> e5
  assert.equal(await pieceOn(page, 28, "b"), 1); // pawn on e5, before the reply
  await page.waitForFunction(
    () => document.getElementById("status")?.textContent?.includes("Your turn"),
    { timeout: 15000 },
  );
  await page.click("#undoBtn");
  assert.equal(await pieceOn(page, 12, "b"), 1); // pawn back on e7
  assert.equal(await page.locator(".sq .piece").count(), 32);
  assert.match(await capturedPanelText(page), /None yet/);
});

await check("win celebration overlay exists, hidden by default (Dec 10, 2026)", async () => {
  // The card is in the DOM from the first paint, hidden until a
  // player checkmate: gold-framed card, the player's king, the
  // result in large type, and the two buttons — Play again and
  // View board. The subtitle and stats are filled in when the
  // card goes up, so they start empty.
  await resetGame(page);
  assert.equal(await page.locator("#winOverlay").count(), 1);
  assert.equal(await page.locator("#winOverlay.show").count(), 0);
  assert.equal(await page.locator("#winConfetti").count(), 1);
  assert.equal(await page.locator("#winConfetti span").count(), 0);
  assert.ok((await page.locator("#winKing").getAttribute("src"))?.includes("white-king-transparent.png"));
  assert.match(await page.textContent("#winTitle"), /Checkmate — you win!/);
  assert.equal((await page.textContent("#winSubtitle")).trim(), "");
  assert.equal((await page.textContent("#winStats")).trim(), "");
  assert.match(await page.textContent("#winPlayAgainBtn"), /Play again/);
  assert.match(await page.textContent("#winViewBoardBtn"), /View board/);
  // The overlay sits above the board (z-index 80) but hidden it
  // must not block clicks: the e2 pawn is still selectable.
  await page.click(sq(52));
  assert.equal(await page.locator(".sq.legal").count(), 2);
  await page.click(sq(52)); // deselect
});

await check("fullscreen button in the top bar, Cross Math styling (Dec 10, 2026)", async () => {
  // The Cross Math fullscreen button, last in the top bar after
  // the language button: blue expand/collapse glyphs, swapped
  // by aria-pressed, bilingual label on aria-label/title.
  await resetGame(page);
  assert.equal(await page.locator("#fullscreenBtn").count(), 1);
  const order = await page.evaluate(() => {
    const ids = [...document.querySelectorAll(".top-actions > *")].map((el) => el.id || el.className);
    return ids;
  });
  // sound, language wrapper, fullscreen — in that order.
  assert.deepEqual(order, ["soundBtn", "lang-wrap", "fullscreenBtn"]);
  assert.equal(await page.locator("#fullscreenBtn svg.icon-fullscreen").count(), 1);
  assert.equal(await page.locator("#fullscreenBtn svg.icon-fullscreen-exit").count(), 1);
  assert.equal(await page.locator("#fullscreenBtn svg use").count(), 0);
  const color = await page.evaluate(() => getComputedStyle(document.getElementById("fullscreenBtn")).color);
  assert.equal(color, "rgb(51, 85, 196)"); // --sort-ink #3355c4
  assert.equal(await page.locator("#fullscreenBtn").getAttribute("aria-pressed"), "false");
  assert.equal(await page.locator("#fullscreenBtn").getAttribute("aria-label"), "Full screen");
  assert.equal(await page.locator("#fullscreenBtn").getAttribute("title"), "Full screen");
  const vis = async (sel) => page.evaluate((s) => getComputedStyle(document.querySelector(s)).display, sel);
  assert.equal(await vis("#fullscreenBtn .icon-fullscreen"), "block");
  assert.equal(await vis("#fullscreenBtn .icon-fullscreen-exit"), "none");
  // The button never highlights or dims — only the glyph swaps.
  assert.equal(await page.locator("#fullscreenBtn").isVisible(), true);
});

await check("fullscreen labels follow the language setting", async () => {
  await page.click("#langBtn");
  await page.click('#langMenu button[data-lang="zh"]');
  assert.equal(await page.locator("#fullscreenBtn").getAttribute("aria-label"), "全屏");
  assert.equal(await page.locator("#fullscreenBtn").getAttribute("title"), "全屏");
  await page.click("#langBtn");
  await page.click('#langMenu button[data-lang="en"]');
  assert.equal(await page.locator("#fullscreenBtn").getAttribute("aria-label"), "Full screen");
  assert.equal(await page.locator("#fullscreenBtn").getAttribute("title"), "Full screen");
});

await check("fullscreen button widens the column to 760px and a second click restores it", async () => {
  await resetGame(page);
  const wrapWidth = () => page.evaluate(() => document.querySelector(".wrap").getBoundingClientRect().width);
  const boardWidth = () => page.evaluate(() => document.querySelector(".board").getBoundingClientRect().width);
  const normalWrap = await wrapWidth();
  const normalBoard = await boardWidth();
  assert.ok(normalWrap <= 621, `normal wrap width ${normalWrap}`);
  await page.click("#fullscreenBtn");
  // Native fullscreen in Chromium, or the expanded fallback where
  // the API is denied: either way the body carries is-fullscreen
  // and the column widens to 760px.
  await page.waitForFunction(() => document.body.classList.contains("is-fullscreen"), undefined, { timeout: 5000 });
  assert.equal(await page.locator("#fullscreenBtn").getAttribute("aria-pressed"), "true");
  assert.equal(await page.locator("#fullscreenBtn").getAttribute("aria-label"), "Exit full screen");
  const wideWrap = await wrapWidth();
  const wideBoard = await boardWidth();
  assert.ok(Math.abs(wideWrap - 760) < 2, `fullscreen wrap width ${wideWrap}`);
  assert.ok(wideBoard > normalBoard + 50, `board grew ${normalBoard} -> ${wideBoard}`);
  const vis = async (sel) => page.evaluate((s) => getComputedStyle(document.querySelector(s)).display, sel);
  assert.equal(await vis("#fullscreenBtn .icon-fullscreen"), "none");
  assert.equal(await vis("#fullscreenBtn .icon-fullscreen-exit"), "block");
  // A second click restores the normal size.
  await page.click("#fullscreenBtn");
  await page.waitForFunction(() => !document.body.classList.contains("is-fullscreen"), undefined, { timeout: 5000 });
  assert.equal(await page.locator("#fullscreenBtn").getAttribute("aria-pressed"), "false");
  assert.equal(await page.locator("#fullscreenBtn").getAttribute("aria-label"), "Full screen");
  assert.ok(Math.abs((await wrapWidth()) - normalWrap) < 2, "wrap back to normal width");
  assert.ok(Math.abs((await boardWidth()) - normalBoard) < 2, "board back to normal width");
});

// No main-page Escape check for native fullscreen: in headless
// Chromium a synthetic Escape does not exit native fullscreen
// (verified Dec 10, 2026 — fullscreenElement stays set after two
// Esc presses, while the button exits at once). Native Esc exit
// is the browser's own behaviour in a real browser; the Escape
// the game itself owns — collapsing the expanded fallback — is
// covered live by the fallback check below, and the keydown
// branch by the state tests.
await check("fullscreen falls back to the expanded in-page mode when the API is unavailable", async () => {
  // A frame without fullscreen permission (the sandboxed app frame
  // reports fullscreenEnabled === false): remove the request
  // function before the page loads, so the button must take the
  // expanded fallback — the game fills the frame in-page.
  const fb = await context.newPage();
  await fb.addInitScript(() => {
    if (window.Element && Element.prototype) Element.prototype.requestFullscreen = undefined;
  });
  await fb.goto(URL, { waitUntil: "networkidle" });
  await fb.click("#fullscreenBtn");
  await fb.waitForFunction(() => document.body.classList.contains("is-expanded"), undefined, { timeout: 5000 });
  assert.equal(await fb.locator("#fullscreenBtn").getAttribute("aria-pressed"), "true");
  assert.equal(await fb.locator("#fullscreenBtn").getAttribute("aria-label"), "Exit full screen");
  const pos = await fb.evaluate(() => getComputedStyle(document.querySelector(".wrap")).position);
  assert.equal(pos, "fixed");
  const wideWrap = await fb.evaluate(() => document.querySelector(".wrap").getBoundingClientRect().width);
  assert.ok(Math.abs(wideWrap - 760) < 2, `fallback wrap width ${wideWrap}`);
  // Escape collapses the fallback (the win card is not up, so
  // the key reaches the fallback branch).
  await fb.keyboard.press("Escape");
  await fb.waitForFunction(() => !document.body.classList.contains("is-expanded"), undefined, { timeout: 5000 });
  assert.equal(await fb.locator("#fullscreenBtn").getAttribute("aria-pressed"), "false");
  assert.equal(await fb.locator("#fullscreenBtn").getAttribute("aria-label"), "Full screen");
  assert.equal(await fb.evaluate(() => getComputedStyle(document.querySelector(".wrap")).position), "static");
  await fb.close();
});

await check("f3 + g4 line stays consistent (mate path is state-tested)", async () => {
  // A scripted mate cannot be driven live: after 1. f3 the computer
  // chooses its own reply, and only e5 (not Nc6, which it played
  // here) opens the queen's diagonal for Qh4#. The checkmate path
  // itself — Fool's mate ending with the banner — is covered by
  // tests/state.test.mjs, which plays both sides move by move.
  // The same holds for a player win: the engine never plays the
  // cooperating replies Scholar's mate needs (at Medium it
  // answers 1. e4 with Nc6, d5 or Nf6 — never e5 in 10 trials),
  // so the celebration card going up on a human checkmate, its
  // Play again / View board dismissals and the fanfare are all
  // covered by tests/state.test.mjs and tests/audio.test.mjs
  // through the real view renderer and the stubbed AudioContext.
  // What the live page can prove is the negative: after a
  // non-mating line the card stays down and no confetti falls.
  await resetGame(page);
  await playMove(page, 53, 45); // f2 -> f3
  await playMove(page, 54, 38); // g2 -> g4
  assert.equal(await pieceOn(page, 45, "w"), 1); // pawn on f3
  assert.equal(await pieceOn(page, 38, "w"), 1); // pawn on g4
  assert.equal(await page.locator("#banner.show").count(), 0);
  assert.equal(await page.locator("#winOverlay.show").count(), 0);
  assert.equal(await page.locator("#winConfetti span").count(), 0);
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
  // The fullscreen button joins the top bar on a phone too, and
  // the bar wraps — the button must be there and fit.
  assert.equal(await mob.locator("#fullscreenBtn").count(), 1);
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
