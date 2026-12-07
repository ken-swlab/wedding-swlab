// LINE ログイン（LIFF）の純粋な部分（Issue #352）。実行: cd app/web && npm test
// ★見本の値は架空★（本物のトークン・LIFF ID・ユーザー ID をここに書かない）
import assert from "node:assert/strict";
import { test } from "node:test";
import { idTokenExpSec, idTokenNeedsRefresh, lineCallback, withoutLineCallback } from "../src/lib/line-login.ts";

/** 署名の無い見本の JWT（中身だけを読む関数のテスト用） */
function fakeToken(payload) {
  const part = (obj) => Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
  return `${part({ alg: "ES256", typ: "JWT" })}.${part(payload)}.c2lnbmF0dXJl`;
}

const NOW_MS = 1_800_000_000_000;
const NOW_SEC = NOW_MS / 1000;
const MARGIN = 300;

test("exp: 中身の exp（秒）を読む。名前に日本語が入っていても読める", () => {
  assert.equal(idTokenExpSec(fakeToken({ iss: "https://access.line.me", exp: NOW_SEC + 3600 })), NOW_SEC + 3600);
  assert.equal(idTokenExpSec(fakeToken({ exp: NOW_SEC, name: "見本 花子🍺" })), NOW_SEC);
});

test("exp: 形が不正・exp が無い・数でないときは null", () => {
  assert.equal(idTokenExpSec(""), null);
  assert.equal(idTokenExpSec("abc"), null);
  assert.equal(idTokenExpSec("a.!!!.c"), null);
  assert.equal(idTokenExpSec(`a.${Buffer.from("not json").toString("base64url")}.c`), null);
  assert.equal(idTokenExpSec(fakeToken({ iat: NOW_SEC })), null);
  assert.equal(idTokenExpSec(fakeToken({ exp: String(NOW_SEC) })), null);
});

test("取り直す: 期限切れ・残りが余裕より少ないときは true", () => {
  assert.equal(idTokenNeedsRefresh(fakeToken({ exp: NOW_SEC - 3600 }), NOW_MS, MARGIN), true); // 1時間前に切れた
  assert.equal(idTokenNeedsRefresh(fakeToken({ exp: NOW_SEC }), NOW_MS, MARGIN), true); // ちょうど切れる
  assert.equal(idTokenNeedsRefresh(fakeToken({ exp: NOW_SEC + MARGIN - 1 }), NOW_MS, MARGIN), true); // 残りわずか
});

test("取り直す: 残りが十分あるときは false", () => {
  assert.equal(idTokenNeedsRefresh(fakeToken({ exp: NOW_SEC + MARGIN }), NOW_MS, MARGIN), false);
  assert.equal(idTokenNeedsRefresh(fakeToken({ exp: NOW_SEC + 3600 }), NOW_MS, MARGIN), false);
});

test("取り直す: exp が読めないときは false（送ってサーバーに任せる）", () => {
  assert.equal(idTokenNeedsRefresh("abc", NOW_MS, MARGIN), false);
  assert.equal(idTokenNeedsRefresh(fakeToken({ iat: NOW_SEC }), NOW_MS, MARGIN), false);
});

test("戻り: LINE のログイン画面からの戻りの種類", () => {
  assert.equal(lineCallback(""), "none");
  assert.equal(lineCallback("?to=/guestbook"), "none");
  assert.equal(lineCallback("?code=abc&state=xyz&liffClientId=1234567890&liffRedirectUri=x"), "code");
  assert.equal(lineCallback("code=abc&liffClientId=1234567890"), "code");
  assert.equal(lineCallback("?code=abc"), "none"); // LIFF の戻りでない code は見ない
  assert.equal(
    lineCallback("?error=access_denied&error_description=x&state=xyz&liffClientId=1234567890&liffOAuth2Error=true"),
    "error",
  );
});

test("戻りのクエリを外す: LINE のものだけ外し、行き先（to・liff.state）は残す", () => {
  const base = "https://example.invalid/invitation";
  assert.equal(
    withoutLineCallback(`${base}?code=abc&state=xyz&liffClientId=1234567890&liffRedirectUri=${encodeURIComponent(base)}`),
    base,
  );
  assert.equal(
    withoutLineCallback(`${base}?to=%2Fguide%2Fpayment&code=abc&liffClientId=1234567890`),
    `${base}?to=%2Fguide%2Fpayment`,
  );
  assert.equal(
    withoutLineCallback(`${base}?error=access_denied&error_description=x&liffOAuth2Error=true&liffIsEscapedFromApp=true`),
    base,
  );
  const deep = new URL(withoutLineCallback(`${base}?liff.state=%3Fto%3D%2Fguide&code=abc&liffClientId=1`));
  assert.equal(deep.searchParams.get("liff.state"), "?to=/guide");
  assert.equal(deep.searchParams.has("code"), false);
});

test("戻りのクエリを外す: 外すものが無ければ、そのまま返す（書き直さない）", () => {
  for (const href of [
    "https://example.invalid/invitation",
    "https://example.invalid/invitation?to=/guide/payment",
    "https://example.invalid/invitation/family#x",
  ]) {
    assert.equal(withoutLineCallback(href), href);
  }
  assert.equal(withoutLineCallback("not a url"), "not a url");
});
