/**
 * 顔の名寄せの基準と、再判定・再スキャンの進め方（Issue #320。基準は Issue #343 で決め直した）。
 *
 * ★顔とみなすのは「誰の顔か分かる顔」だけ★ 判定は lib/face-standard.ts の faceStandardIssue。
 *   共通    : 確度 FACE_MIN_CONFIDENCE 以上・左右の向き FACE_MAX_YAW_DEG 以内
 *   50px 以上: 共通の条件だけで顔とみなす（シャープさ・比は見ない）
 *   40〜49px : さらに、一番大きい顔との比 FACE_SMALL_MIN_RELATIVE 以上 かつ シャープさ FACE_SMALL_MIN_SHARPNESS 以上
 *   40px 未満: 顔とみなさない
 * ★シャープさは小さい顔にだけ使う★ 古いスマホの写真はシャープさが低く出て、10〜30 でも問題ない写真がある。
 * ★比は背景の他人を落とすため★ 集合写真の2列目は1列目の 0.6〜0.9、居酒屋の後ろの他人は 0.2〜0.4 になりやすい。
 * 基準を変えても別人に紐付く危険は増えない（照合の類似度は別。下の FACE_MATCH_THRESHOLD）。
 *   値を変えるときは .claude/rules/media.md と docs/product-decisions.md も直す。
 */

/** 確度（Rekognition の Confidence。丸めない値）。これ未満は顔とみなさない */
export const FACE_MIN_CONFIDENCE = 99.9;

/** 顔の幅の下限（向きを直した軽量版の上の px）。これ未満は顔とみなさない */
export const FACE_MIN_WIDTH_PX = 40;

/** この幅（px）以上の顔は、シャープさ・比を問わない */
export const FACE_FREE_WIDTH_PX = 50;

/** 40〜49px の顔に求める、同じ写真で一番大きい顔の幅との比 */
export const FACE_SMALL_MIN_RELATIVE = 0.5;

/** 40〜49px の顔に求めるシャープさ（Quality.Sharpness。0〜100） */
export const FACE_SMALL_MIN_SHARPNESS = 20;

/** 左右の向き（Pose.Yaw の絶対値、度）。これを超える横顔は除く */
export const FACE_MAX_YAW_DEG = 45;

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
