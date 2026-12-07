/**
 * 裏のタグ（承認後の写真の分け方だけに使うタグ）。
 *
 * ★ゲストには、名前も「付いていること」も見せない★ ほかのゲストにも本人にも。
 *   - 定義は backTags/{id}（Rules に書かない＝クライアントからは管理者も読み書きできない。読み書きは /api/admin/back-tags だけ）
 *   - 誰に付いているかは guestAdmin/{uid}.backTags（管理者だけが読める。書くのは /api/admin/update-guest だけ）
 *   - ログインの情報（Custom Claims）・guests.tags・tags には入れない。権限・公開範囲・コミュニティ・投稿画面は裏のタグを知らない
 * 使うのは承認後の写真（/api/guest/welcome）だけ。優先順は「裏のタグ → ふつうのタグ → 全員」。
 * ID は作ったタグと同じ形（c_ + 8 桁の16進数。config/tags.ts の CUSTOM_TAG_ID_RE）で、tags と重ならないようにする
 * （今あるタグを移したときは同じ ID のまま。承認後の写真の設定をそのまま使えるように）。
 */

/** 裏のタグの数の上限 */
export const MAX_BACK_TAGS = 60;

/** 1人に付けられる裏のタグの数 */
export const MAX_BACK_TAGS_PER_GUEST = 20;

/** backTags を読む上限 */
export const BACK_TAGS_READ_LIMIT = 200;

/** 今あるタグを移すとき、一度に扱う人数の上限（guests の tags で探す） */
export const BACK_TAG_MOVE_MEMBER_LIMIT = 500;

/** /admin/welcome で、裏のタグが付いている人を読む上限（guestAdmin） */
export const BACK_TAG_MEMBERS_READ_LIMIT = 500;
