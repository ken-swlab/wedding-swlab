// 公式 LINE の友だち追加のページ（/line/<鍵>）の純粋な部分。実行: cd app/web && npm test
// ★見本の値は架空★（本物の公式アカウントの名前・ID・URL をここに書かない）
import assert from "node:assert/strict";
import { test } from "node:test";
import { addFriendUrl, keyMatches, normalizeKey, parseBotInfo, safePictureUrl } from "../src/lib/line-friend.ts";

test("鍵: 環境変数の形を確かめる。無い・短い・使えない文字は null（どの URL でも 404）", () => {
  assert.equal(normalizeKey("Ab12-_xy"), "Ab12-_xy");
  assert.equal(normalizeKey("  Ab12-_xy \n"), "Ab12-_xy");
  assert.equal(normalizeKey(undefined), null);
  assert.equal(normalizeKey(""), null);
  assert.equal(normalizeKey("abc12"), null);
  assert.equal(normalizeKey("abc/123"), null);
  assert.equal(normalizeKey("あいうえおか"), null);
  assert.equal(normalizeKey("a".repeat(65)), null);
});

test("鍵: 同じときだけ通す。期待値が無ければ何も通さない", () => {
  assert.equal(keyMatches("Ab12-_xy", "Ab12-_xy"), true);
  assert.equal(keyMatches("Ab12-_xz", "Ab12-_xy"), false);
  assert.equal(keyMatches("ab12-_xy", "Ab12-_xy"), false);
  assert.equal(keyMatches("Ab12-_xy0", "Ab12-_xy"), false);
  assert.equal(keyMatches("Ab12-_xy", null), false);
  assert.equal(keyMatches("", null), false);
  assert.equal(keyMatches("../../x", "Ab12-_xy"), false);
});

test("友だち追加の URL: @ を %40 にして line.me/R/ti/p/ に付ける", () => {
  assert.equal(addFriendUrl("@abc1234x"), "https://line.me/R/ti/p/%40abc1234x");
});

test("トプ画: https で、CSP の img-src にあるホストだけ受け付ける", () => {
  assert.deepEqual(safePictureUrl("https://profile.line-scdn.net/0hSample"), { url: "https://profile.line-scdn.net/0hSample", badHost: null });
  assert.deepEqual(safePictureUrl("https://obs.line-scdn.net/0hSample"), { url: "https://obs.line-scdn.net/0hSample", badHost: null });
  assert.deepEqual(safePictureUrl("http://profile.line-scdn.net/0hSample"), { url: null, badHost: null });
  assert.deepEqual(safePictureUrl("https://example.com/a.jpg"), { url: null, badHost: "example.com" });
  assert.deepEqual(safePictureUrl("https://profile.line-scdn.net.example.com/a"), { url: null, badHost: "profile.line-scdn.net.example.com" });
  assert.deepEqual(safePictureUrl("javascript:alert(1)"), { url: null, badHost: null });
  assert.deepEqual(safePictureUrl("not a url"), { url: null, badHost: null });
  assert.deepEqual(safePictureUrl(undefined), { url: null, badHost: null });
  assert.deepEqual(safePictureUrl(""), { url: null, badHost: null });
});

test("GET /v2/bot/info の応答: 名前・トプ画・友だち追加の URL にする", () => {
  const r = parseBotInfo({
    userId: "Uxxxxxxxx",
    basicId: "@abc1234x",
    displayName: "  見本のアカウント  ",
    pictureUrl: "https://profile.line-scdn.net/0hSample",
    chatMode: "bot",
  });
  assert.deepEqual(r, {
    account: {
      displayName: "見本のアカウント",
      pictureUrl: "https://profile.line-scdn.net/0hSample",
      addFriendUrl: "https://line.me/R/ti/p/%40abc1234x",
    },
    badHost: null,
  });
});

test("GET /v2/bot/info の応答: トプ画が無い・想定外のホストなら画像なし（ホスト名はログ用に返す）", () => {
  assert.equal(parseBotInfo({ basicId: "@abc1234x", displayName: "見本" })?.account.pictureUrl, null);
  const bad = parseBotInfo({ basicId: "@abc1234x", displayName: "見本", pictureUrl: "https://cdn.example.com/p" });
  assert.equal(bad?.account.pictureUrl, null);
  assert.equal(bad?.badHost, "cdn.example.com");
});

test("GET /v2/bot/info の応答: 名前か ID が無い・形が違えば null（ページは「表示できません」）", () => {
  assert.equal(parseBotInfo(null), null);
  assert.equal(parseBotInfo("x"), null);
  assert.equal(parseBotInfo({ basicId: "@abc1234x" }), null);
  assert.equal(parseBotInfo({ basicId: "@abc1234x", displayName: "   " }), null);
  assert.equal(parseBotInfo({ displayName: "見本" }), null);
  assert.equal(parseBotInfo({ displayName: "見本", basicId: "abc1234x" }), null);
  assert.equal(parseBotInfo({ displayName: "見本", basicId: "@abc/../x" }), null);
});

test("GET /v2/bot/info の応答: 長すぎる名前は切る", () => {
  const r = parseBotInfo({ basicId: "@abc1234x", displayName: "あ".repeat(500) });
  assert.equal(r?.account.displayName.length, 100);
});
