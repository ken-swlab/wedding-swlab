/**
 * 招待状（/invitation）の画面の決まりごと。クライアントで使う。
 * ★新郎新婦の名前・会場はここに書かない★ 本物は Firestore の config/invitation にだけあり、
 *   サーバー（src/lib/invitation-server.ts）が読んで API から返す。
 * オープニング演出のタイミングは src/config/opening.ts。
 */
/** オープニングのタイムの下に添える一言 */
export const OPENING_NOTE = {
  /** 一発勝負（これが記録になる）。承認前 */
  recordPending: "承認後、ランキングで見られます",
  /** 一発勝負（これが記録になる）。承認済み（コミュニティから） */
  record: "これがあなたの記録です",
  /**
   * すでに記録がある（見返し）。recorded は保存済みの記録を formatReaction で整えたもの（Issue #199）。
   * ★大きい数字は今回のタイム、ここで記録を言い分ける★ 2つの数字が違っても「壊れている」と思われないように。
   * 改行は DiveScene が whitespace-pre-line で出す
   */
  replay: (recorded: string) => `記録は最初の1回だけ。\nあなたの記録は ${recorded} 秒`,
  /** 管理者の確認用ページ */
  test: "テストのため、記録はされません",
} as const;

/**
 * 招待状の色（Issue #166）。オープニングと地続きの専用の場面なので、テーマ（stone など）には従わせない
 * （config/opening.ts の OPENING_COLORS と同じ扱い）。
 * ★招待状（読む場面）の差し色は金の1色だけ★（Issue #189 でオレンジをやめた）。
 *   水泳の色（コースロープの赤・青、電光掲示板のオレンジなど）は黒の画面（オープニング）だけで使う。
 */
export const INVITATION_COLORS = {
  /** 紙の地（招待状とエントリー画面） */
  paper: "#faf9f7",
  /** 文字の墨色（シルエット写真に重ねる黒い文字） */
  ink: "#2b2925",
  /** 金。「&」・当日の流れの点（挙式・披露宴は塗り、ほかは線）・エントリー画面の挙式・披露宴のチップの枠 */
  gold: "#b08a5a",
  /** エントリー画面の挙式・披露宴のチップの地 */
  goldSoft: "#f7f1e8",
  /** 当日の流れの点をつなぐ縦線（薄いベージュ） */
  line: "#d8d2c8",
  /** 当日のおたのしみ・VENUE の項目の間の罫線（白いカードの代わり。Issue #189） */
  rule: "#e3ded6",
  /** 「エントリーする」のボタンの地。stone-900 より一段やわらかい墨色 */
  button: "#2b2724",
} as const;

/** 2回目以降に招待状を開いた人に、画面下の「エントリーする」を下からふわっと出すまで (ms。Issue #166) */
export const ENTRY_BAR_DELAY_MS = 900;

/**
 * 招待状の表紙の、名前以外の文字の大きさ (px。文字の倍率 --inv-scale を掛ける前)。
 * 親族用は年配の人にも読めるように大きくする。★日付は名前（32px）より大きくしない★（Issue #189。名前が先に目に入るように）
 */
export const INVITATION_COVER_PX = {
  friend: { label: 11, date: 24, weekday: 12, venue: 12, scroll: 10 },
  family: { label: 14, date: 28, weekday: 16, venue: 17, scroll: 12 },
} as const;

/**
 * 1画面目（名前・日付・会場）を画面の高さより低くする分 (px。Issue #178)。
 * 続きがあると分かるように。シルエット写真は、この下の大きな余白（globals.css の .invitation-hero-space）のさらに下に出す（Issue #193）。
 */
export const INVITATION_PEEK_PX = 72;

/**
 * シルエット写真（2色刷り）を「スクロールのご褒美」として出す決まりごと（Issue #193）。
 *   表紙と写真の間の空白（30svh。svh を使えない環境は 30vh）は CSS で書く（globals.css の .invitation-hero-space）。
 *   ★1画面目に写真を一切のぞかせない★ SCROLL の線をたどった先で、浮かび上がるのを見せるため。
 *   revealRootMargin … 写真の上端が画面の下から 20% ほど入ったら出す（目の前で浮かび上がるように）。
 *   friend / family … 写真の幅（本文の幅に対する %）と枠の縦横比。親族用は、ふたりの全身を大きく見せる縦長（画像も 4:5 で作る）。
 *   gapBelowPx … 写真の下端から次の見出し（FROM US）まで。ほかの見出しの間（44〜56px）の約2倍で、ひと区切りつける。
 */
export const INVITATION_HERO = {
  friend: { widthPercent: 58, aspectRatio: "1 / 1" },
  family: { widthPercent: 90, aspectRatio: "4 / 5" },
  revealRootMargin: "0px 0px -20% 0px",
  gapBelowPx: 96,
} as const;

/**
 * 招待状を読んだ（回答した・一度最後まで読んだ）印を置く localStorage のキー（Issue #178）。
 * 印があれば、2回目以降は画面下の「エントリーする」を最初から出す。中身は "1" だけ（個人の情報は置かない）。
 */
export const INVITATION_READ_STORAGE_KEY = "wedding:invitation-read";

/** この端末で最後に開いた招待状の種類（"friend" / "family"。Issue #240。lib/invitation-kind-local.ts） */
export const INVITATION_KIND_KEY = "wedding:invitation-kind";
