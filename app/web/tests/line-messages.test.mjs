// 公式 LINE の通知の文面（src/config/line-messages.ts）。実行: cd app/web && npm test
// ★見本の名前は架空★（本物のゲスト・新郎新婦の名前をここに書かない）
import assert from "node:assert/strict";
import { test } from "node:test";
import { NOTIFY_NAME_MAX, notifyGuestName, pendingApprovalFlexMessage } from "../src/config/line-messages.ts";

const card = (count, name) => {
  const m = pendingApprovalFlexMessage(count, name);
  const [title, body] = m.contents.body.contents;
  return { altText: m.altText, title: title.text, body: body.text };
};

test("承認待ち: 本名はカードの本文にだけ入り、altText（ロック画面・トーク一覧）には入らない", () => {
  const c = card("3", "見本 太郎");
  assert.equal(c.altText, "承認待ちのゲストがいます（3 人）");
  assert.equal(c.title, "承認待ちのゲストがいます");
  assert.equal(c.body, "見本 太郎 さんが登録しました。承認待ちは全部で 3 人です。管理画面から承認できます。");
  assert.ok(!c.altText.includes("見本"));
  assert.ok(!c.title.includes("見本"));
});

test("承認待ち: 名前が無いときは、名前なしの文（いままでと同じ）", () => {
  const c = card("2", null);
  assert.equal(c.altText, "承認待ちのゲストがいます（2 人）");
  assert.equal(c.body, "承認待ちが 2 人います。管理画面から承認できます。");
});

test("名前の整え方: 文字列でない・空・空白だけは null", () => {
  assert.equal(notifyGuestName(undefined), null);
  assert.equal(notifyGuestName(null), null);
  assert.equal(notifyGuestName(123), null);
  assert.equal(notifyGuestName(""), null);
  assert.equal(notifyGuestName(" 　 "), null);
  assert.equal(notifyGuestName("​‮"), null);
});

test("名前の整え方: 改行・タブは空白に、ゼロ幅・向きを変える記号は消し、空白は1つにまとめる", () => {
  assert.equal(notifyGuestName("  見本  太郎 "), "見本 太郎");
  assert.equal(notifyGuestName("見本　太郎"), "見本 太郎");
  assert.equal(notifyGuestName("見本\n太郎"), "見本 太郎");
  assert.equal(notifyGuestName("見本\t\r\n太郎"), "見本 太郎");
  assert.equal(notifyGuestName("見​本 太‮郎"), "見本 太郎");
});

test("名前の整え方: 上限を超えたら切って「…」を付ける（文字数は絵文字なども1文字で数える）", () => {
  assert.equal(notifyGuestName("あ".repeat(NOTIFY_NAME_MAX)), "あ".repeat(NOTIFY_NAME_MAX));
  assert.equal(notifyGuestName("あ".repeat(NOTIFY_NAME_MAX + 1)), `${"あ".repeat(NOTIFY_NAME_MAX)}…`);
  const long = "😀".repeat(NOTIFY_NAME_MAX + 5);
  assert.equal(notifyGuestName(long), `${"😀".repeat(NOTIFY_NAME_MAX)}…`);
});
