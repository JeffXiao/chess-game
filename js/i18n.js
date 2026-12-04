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
    title: "Chess", subtitle: "You play White against the computer. Same board at every level — only the computer's thinking changes.",
    easy: "Easy", easyDesc: "Thinks 1 move ahead", medium: "Medium", mediumDesc: "Thinks 2 moves ahead",
    hard: "Hard", hardDesc: "Thinks 3 moves ahead", expert: "Expert", expertDesc: "Thinks 4 moves ahead",
    computer: "Computer", you: "You", thinking: "· thinking…",
    timeLabel: "Time", hintsLabel: "Hints",
    newGame: "New game", undo: "Undo", hint: "Hint", flip: "Flip board", moves: "Moves",
    view3d: "3D view", view2d: "2D view",
    view3dOn: "3D view on — tap 2D to go back to the flat board.",
    view2dOn: "2D view — the flat board.",
    promoteTo: "Promote to",
    yourTurn: "Your turn", yourTurnCheck: "Your turn — you are in check!",
    computerTurn: "Computer is thinking…", noMovesYet: "No moves yet",
    youWin: "Checkmate — you win!", computerWins: "Checkmate — the computer wins",
    drawStalemate: "Stalemate — it's a draw", drawFifty: "Draw — fifty moves without a capture or pawn move",
    drawMaterial: "Draw — neither side can checkmate", drawRepetition: "Draw — the same position three times",
    hintText: function (san, fromTo) { return "Hint — your move: try " + san + " (" + fromTo + ")"; },
    levelNow: function (name) { return "Level: " + name + ". It applies from the computer's next move."; },
    gameStarted: "New game. You are White — good luck!",
    undone: "Took back the last round of moves.",
    resetTitle: "Reset this game?",
    resetText: "Resetting restarts from the starting position at the same level, and the moves, captured pieces and clocks start over.",
    yes: "Yes", no: "No"
  },
  zh: {
    title: "国际象棋", subtitle: "你执白棋对战电脑。每个级别棋盘相同 — 只是电脑思考的深度不同。",
    easy: "简单", easyDesc: "向前想 1 步", medium: "中等", mediumDesc: "向前想 2 步",
    hard: "困难", hardDesc: "向前想 3 步", expert: "专家", expertDesc: "向前想 4 步",
    computer: "电脑", you: "你", thinking: "· 思考中…",
    timeLabel: "时间", hintsLabel: "提示",
    newGame: "新对局", undo: "悔棋", hint: "提示", flip: "翻转棋盘", moves: "棋谱",
    view3d: "3D 视图", view2d: "2D 视图",
    view3dOn: "已切换到 3D 视图 — 点 2D 回到平面棋盘。",
    view2dOn: "2D 视图 — 平面棋盘。",
    promoteTo: "升变为",
    yourTurn: "轮到你走棋", yourTurnCheck: "轮到你走棋 — 你被将军了!",
    computerTurn: "电脑思考中…", noMovesYet: "还没有棋步",
    youWin: "将死 — 你赢了!", computerWins: "将死 — 电脑赢了",
    drawStalemate: "逼和 — 和棋", drawFifty: "和棋 — 五十步内无吃子也无兵移动",
    drawMaterial: "和棋 — 双方都无法将死对方", drawRepetition: "和棋 — 同一局面出现三次",
    hintText: function (san, fromTo) { return "提示 — 轮到你走:可以试试 " + san + "(" + fromTo + ")"; },
    levelNow: function (name) { return "级别:" + name + "。从电脑下一步开始生效。"; },
    gameStarted: "新对局开始。你执白棋 — 祝你好运!",
    undone: "已悔掉上一轮棋。",
    resetTitle: "重新开始这局?",
    resetText: "重置会以相同级别从起始局面重新开始,棋谱、吃掉的棋子和时钟都会重新开始。",
    yes: "是", no: "否"
  }
};

// Board glyphs: the same Unicode chess characters the original used
// for pieces on the board, in the captured trays, in the drag ghost
// and in the promotion chooser.
export const GLYPHS = { K: "♚", Q: "♛", R: "♜", B: "♝", N: "♞", P: "♟" };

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
