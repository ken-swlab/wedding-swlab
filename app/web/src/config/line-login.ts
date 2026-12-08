/**
 * LINE ログイン（LIFF）の定数（Issue #352）。
 */

/**
 * ID トークンの残りがこの秒数を切っていたら、送らずにログインし直す (秒)。
 * LINE の ID トークンは約1時間で切れる。送ってからサーバーが LINE に確かめるまでの間に切れないよう、少し前で取り直す。
 */
export const ID_TOKEN_REFRESH_MARGIN_SEC = 300;
