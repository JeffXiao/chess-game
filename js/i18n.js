// js/i18n.js — all user-facing words, in both languages.
//
// The strings below are copied verbatim from the original single-file
// game, so the rebuilt game says exactly what the old one said. The
// `hintText` and `levelNow` entries are functions (not plain strings)
// because they take a value — the hinted move, or the level name —
// and build a sentence around it. Keep them as functions: the view
// calls them through translate() and gets a function back, exactly
// as the original `t("hintText")(san, fromTo)` did.

export const I18N = {
  en: {
    title: "Chess",
    easy: "Easy", easyDesc: "Thinks 1 move ahead", medium: "Medium", mediumDesc: "Thinks 2 moves ahead",
    hard: "Hard", hardDesc: "Thinks 3 moves ahead", expert: "Expert", expertDesc: "Thinks 4 moves ahead",
    computer: "Computer", you: "You", thinking: "· thinking…",
    // Who plays first: the two-way switch in the top bar. "You
    // first" (you are White) or "Computer first" (the computer
    // opens as White and you play Black, at the bottom).
    youFirst: "You first", computerFirst: "Computer first",
    timeLabel: "Time", hintsLabel: "Hints",
    undo: "Undo", hint: "Hint", flip: "Flip board",
    // Fullscreen button (Dec 10, 2026): the label is set
    // imperatively on aria-label/title by updateFullscreenButton,
    // so it follows the language and the fullscreen state.
    fullscreenLabel: "Full screen", fullscreenExitLabel: "Exit full screen",
    capturedByYou: "Captured by you", capturedByComputer: "Captured by computer",
    noCapturesYet: "None yet",
    promoteTo: "Promote to",
    yourTurn: "Your turn", yourTurnCheck: "Your turn — you are in check!",
    computerTurn: "Computer is thinking…",
    youWin: "Checkmate — you win!", computerWins: "Checkmate — the computer wins",
    // Win celebration card (Dec 10, 2026): the congratulations
    // line names the level beaten, the stats line the game's
    // moves / time / hints, and the two buttons dismiss it —
    // Play again starts a fresh game, View board leaves the
    // small result banner showing.
    winSubtitle: function (levelName) { return "Congratulations — you beat the computer on " + levelName + "."; },
    winStats: function (moves, time, hints) {
      return moves + (moves === 1 ? " move" : " moves") + " · " + time +
             " · " + hints + (hints === 1 ? " hint" : " hints");
    },
    playAgain: "Play again", viewBoard: "View board",
    drawStalemate: "Stalemate — it's a draw", drawFifty: "Draw — fifty moves without a capture or pawn move",
    drawMaterial: "Draw — neither side can checkmate", drawRepetition: "Draw — the same position three times",
    hintText: function (san, fromTo) { return "Hint — your move: try " + san + " (" + fromTo + ")"; },
    levelNow: function (name) { return "Level: " + name + ". It applies from the computer's next move."; },
    gameStarted: "New game. You are White — good luck!",
    gameStartedBlack: "New game. You are Black — the computer moves first.",
    undone: "Took back the last round of moves.",
    resetTitle: "Reset this game?",
    resetText: "Resetting restarts from the starting position at the same level, and the captured pieces and clocks start over. You can choose again who plays first.",
    yes: "Yes", no: "No"
  },
  zh: {
    title: "国际象棋",
    easy: "简单", easyDesc: "向前想 1 步", medium: "中等", mediumDesc: "向前想 2 步",
    hard: "困难", hardDesc: "向前想 3 步", expert: "专家", expertDesc: "向前想 4 步",
    computer: "电脑", you: "你", thinking: "· 思考中…",
    // 先走方:顶栏的双向开关。"你先走"(你执白棋)或"电脑先走"
    // (电脑执白棋先走,你执黑棋,棋盘翻转后你的棋子在下方)。
    youFirst: "你先走", computerFirst: "电脑先走",
    timeLabel: "时间", hintsLabel: "提示",
    undo: "悔棋", hint: "提示", flip: "翻转棋盘",
    // 全屏按钮(2026年12月10日):标签由 updateFullscreenButton
    // 根据当前语言和全屏状态写到 aria-label/title 上。
    fullscreenLabel: "全屏", fullscreenExitLabel: "退出全屏",
    capturedByYou: "你吃掉的棋子", capturedByComputer: "电脑吃掉的棋子",
    noCapturesYet: "尚未吃子",
    promoteTo: "升变为",
    yourTurn: "轮到你走棋", yourTurnCheck: "轮到你走棋 — 你被将军了!",
    computerTurn: "电脑思考中…",
    youWin: "将死 — 你赢了!", computerWins: "将死 — 电脑赢了",
    // 胜利庆祝卡片(2026年12月10日):祝贺语写明战胜的难度,
    // 数据行写明本局的步数 / 用时 / 提示次数;两个按钮用于
    // 关闭卡片——"再来一局"开始新对局,"查看棋盘"只留下
    // 上方的小横幅显示结果。
    winSubtitle: function (levelName) { return "恭喜你 — 你战胜了" + levelName + "难度的电脑。"; },
    winStats: function (moves, time, hints) {
      return moves + " 步 · 用时 " + time + " · 提示 " + hints + " 次";
    },
    playAgain: "再来一局", viewBoard: "查看棋盘",
    drawStalemate: "逼和 — 和棋", drawFifty: "和棋 — 五十步内无吃子也无兵移动",
    drawMaterial: "和棋 — 双方都无法将死对方", drawRepetition: "和棋 — 同一局面出现三次",
    hintText: function (san, fromTo) { return "提示 — 轮到你走:可以试试 " + san + "(" + fromTo + ")"; },
    levelNow: function (name) { return "级别:" + name + "。从电脑下一步开始生效。"; },
    gameStarted: "新对局开始。你执白棋 — 祝你好运!",
    gameStartedBlack: "新对局开始。你执黑棋 — 电脑先走。",
    undone: "已悔掉上一轮棋。",
    resetTitle: "重新开始这局?",
    resetText: "重置会以相同级别从起始局面重新开始,吃掉的棋子和时钟都会重新开始。重置后可以重新选择谁先走。",
    yes: "是", no: "否"
  }
};

// Piece artwork file names: the flat black-and-white PNG set in
// assets/, renders of the original Cburnett vector pieces (the
// Wikipedia/lichess set, chosen Dec 17, 2026) — one
// file per piece, both colours. The file names are fixed (never
// user input), so a piece image's src is always built from these
// constants plus the piece's colour.
export const PIECE_FILES = { K: "king", Q: "queen", R: "rook", B: "bishop", N: "knight", P: "pawn" };

// Full piece names for the hover popup, per language. The popup says
// the colour too, so a black knight and a white knight are never
// confused: "White Knight" / "Black King" in English, 白方骑士 /
// 黑方国王 in Chinese.
export const PIECE_NAMES = {
  en: { K: "King", Q: "Queen", R: "Rook", B: "Bishop", N: "Knight", P: "Pawn" },
  zh: { K: "国王", Q: "王后", R: "战车", B: "主教", N: "骑士", P: "兵" }
};

export const PIECE_COLOR_NAMES = {
  en: { w: "White", b: "Black" },
  zh: { w: "白方", b: "黑方" }
};

// "White Knight" / "白方骑士" for a board string like "wN".
// Falls back to English names when the language has no table, so a
// bad stored language can never leave the popup blank.
export function pieceLabel(lang, piece) {
  const names = PIECE_NAMES[lang] || PIECE_NAMES.en;
  const colors = PIECE_COLOR_NAMES[lang] || PIECE_COLOR_NAMES.en;
  // Chinese reads naturally joined (白方骑士); English takes a space.
  return lang === "zh" ? colors[piece[0]] + names[piece[1]]
                        : colors[piece[0]] + " " + names[piece[1]];
}

// Look a key up in one language's table, falling back to English
// when the language or the key is missing. Returns the raw value,
// so function entries (hintText, levelNow) come back callable.
export function translate(lang, key) {
  const table = I18N[lang] || I18N.en;
  const val = table[key];
  return val === undefined ? I18N.en[key] : val;
}
