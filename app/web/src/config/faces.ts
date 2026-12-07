/**
 * 顔の名寄せの基準と、再判定・再スキャンの進め方（Issue #320）。
 *
 * ★顔とみなすのは「誰の顔か分かる顔」だけ★
 *   集合写真の奥の小さい顔・大きく横を向いた顔・ぼやけた顔まで拾うと、名寄せの未処理が埋まり、
 *   照合にも使えない（切り抜きが小さすぎて AI に渡らない）。基準を上げても別人に紐付く危険は増えない
 *   （代わりに、小さい顔・横顔は名寄せされなくなる）。
 *   値を変えるときは .claude/rules/media.md と docs/product-decisions.md も直す。
 */

/** 検出の信頼度（Rekognition の Confidence）。これ未満は顔とみなさない */
export const FACE_MIN_CONFIDENCE = 95;

/**
 * 顔の幅（向きを直した画像の上の px）。これ未満は顔とみなさない。
 * ★照合の切り抜き（rekognition.ts の MIN_CROP_PX = 80）より大きくしておく★
 *   切り抜きは顔の幅に余白 40% を足すので、80px 以上の顔なら必ず照合に回せる。
 */
export const FACE_MIN_WIDTH_PX = 80;

/** 左右の向き（Pose.Yaw の絶対値、度）。これを超える横顔は除く */
export const FACE_MAX_YAW_DEG = 45;

/** ぼやけ（Quality.Sharpness。0〜100）。これ未満は除く（目安。様子を見て調整する） */
export const FACE_MIN_SHARPNESS = 10;

/**
 * 照合の類似度のしきい値。
 * ★下げない★ 下げると別人に写真が紐付く（その人の「写っている写真」に他人の写真が出る）。
 */
export const FACE_MATCH_THRESHOLD = 80;

/** 再判定（/api/admin/faces/retry）1回で見る顔の数 */
export const FACE_RETRY_BATCH = 12;

/** 再スキャン（/api/faces/detect の scan）1回で顔を検出する投稿の数 */
export const FACE_SCAN_BATCH = 3;

/** 再スキャン1回で読む投稿の数の上限（検出済みの投稿は読むだけで飛ばす） */
export const FACE_SCAN_READ_LIMIT = 100;

/**
 * 1回の呼び出しで新しい処理を始めてよい時間（ミリ秒）。
 * ★maxDuration（60 秒）より短く★ 超えたらそこで止めて続きの位置を返す（途中で切られると、どこまで済んだか分からなくなる）。
 */
export const FACE_JOB_BUDGET_MS = 35_000;

/** 画面の未処理の一覧に出す数（Rules の faces の limit の上限と同じ） */
export const FACE_UNMATCHED_PAGE = 300;

/** 画面が 429 を受けたときに待つ時間（ミリ秒） */
export const FACE_RATE_LIMIT_WAIT_MS = 10_000;

/** 処理済みの人ごとの一覧で、1人あたりに出す新しい顔の数（Issue #326） */
export const FACE_PEOPLE_SAMPLES = 6;

/**
 * 顔の記録を作る下限（Issue #342）。基準（上の FACE_MIN_*）に合わない顔も、ここを超えれば
 * 「自動で無視（理由つき）」として記録を残し、写りの値（metrics）を付ける。基準を決め直す（#343）ときに見直せるように。
 * ★ここより小さい・確度の低い検出は記録しない★ 模様や看板の顔まで残すと、無視した顔の一覧が埋まる。
 */
export const FACE_RECORD_MIN_CONFIDENCE = 90;
export const FACE_RECORD_MIN_WIDTH_PX = 40;

/** 写りの測り直し（/api/admin/faces/measure）1回で測る投稿の数 */
export const FACE_MEASURE_BATCH = 3;

/** 測り直しで、今ある顔の記録と同じ顔とみなす枠の重なり（IoU） */
export const FACE_MATCH_IOU = 0.5;
