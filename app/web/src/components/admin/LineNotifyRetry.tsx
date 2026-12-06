"use client";

import { useState } from "react";
import { postJson } from "@/lib/api-client";

/**
 * 公式 LINE の通知の再送（Issue #168）。アウトボックスの送信待ちを、サーバーから送る（/api/admin/notify/retry）。
 * ★失敗した通知は、先に scripts/ops.mjs notify retry で送信待ちに戻す★ このボタンは送信待ちを送るだけ。
 * 再送しても、同じ通知が重複して届くことはない（retryKey）。
 */
/** テスト送信の結果を、管理者向けの文にする（送らなかった理由ごとに、次にすることが分かるように） */
function testResultText(r: { status: string | null; skipReason: string | null; lastErrorCode: string | null }): string {
  if (r.status === "sent") return "送りました。自分の LINE に「【テスト】承認されました」が届いたか確かめてください";
  if (r.status === "failed") return `送れませんでした（${r.lastErrorCode ?? "不明"}）。友だち追加・ブロック・トークンを確かめてください`;
  switch (r.skipReason) {
    case "off":
      return "送りませんでした：通知のモードが off です（ops.mjs notify mode adminsOnly）";
    case "dryRun":
      return "送りませんでした：通知のモードが dryRun です（内容はサーバーのログに出ました）";
    case "noToken":
      return "送りませんでした：この環境には LINE のトークンがありません（本番だけで送れます）";
    case "quota":
      return "送りませんでした：今月の通数の残りが少ないか、読めませんでした";
    case "notLine":
      return "送りませんでした：LINE でログインしたアカウントではありません";
    case "notAdmin":
      return "送りませんでした：管理者として確認できませんでした";
    default:
      return "結果を確かめられませんでした";
  }
}

export function LineNotifyRetry() {
  const [testBusy, setTestBusy] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  async function sendTest() {
    setTestBusy(true);
    setTestResult(null);
    setTestError(null);
    try {
      const r = await postJson<{ status: string | null; skipReason: string | null; lastErrorCode: string | null }>("/api/admin/notify/test", {});
      setTestResult(testResultText(r));
    } catch (e) {
      setTestError(e instanceof Error ? e.message : "テスト送信できませんでした");
    } finally {
      setTestBusy(false);
    }
  }

  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function retry() {
    setBusy(true);
    setResult(null);
    setError(null);
    try {
      const r = await postJson<{ sent: number; failed: number; skipped: number }>("/api/admin/notify/retry", {});
      setResult(r.sent + r.failed + r.skipped === 0 ? "送信待ちの通知はありません" : `送信 ${r.sent} 件・失敗 ${r.failed} 件・送らず ${r.skipped} 件`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "再送できませんでした");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-2xl border border-stone-200/80 bg-white p-4 text-sm shadow-sm">
      <button
        type="button"
        onClick={retry}
        disabled={busy}
        className="min-h-11 touch-manipulation rounded-full bg-stone-900 px-4 text-sm font-medium text-white hover:bg-stone-700 disabled:opacity-40"
      >
        {busy ? "送信中…" : "送信待ちの通知を送る"}
      </button>
      {result && <p className="mt-2 text-xs text-stone-600">{result}</p>}
      {error && <p role="alert" className="mt-2 rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>}
      <div className="mt-4 border-t border-stone-200 pt-4">
        <button
          type="button"
          onClick={sendTest}
          disabled={testBusy}
          className="min-h-11 touch-manipulation rounded-full border border-stone-900 px-4 text-sm font-medium text-stone-900 hover:bg-stone-100 disabled:opacity-40"
        >
          {testBusy ? "送信中…" : "自分にテスト送信"}
        </button>
        <p className="mt-1 text-xs text-stone-400">自分の LINE にだけ届きます。中身はゲストに届く「承認されました」と同じです（1通ぶん通数を使います）。</p>
        {testResult && <p className="mt-2 text-xs text-stone-600">{testResult}</p>}
        {testError && <p role="alert" className="mt-2 rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700">{testError}</p>}
      </div>
    </div>
  );
}
