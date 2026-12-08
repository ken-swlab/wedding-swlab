"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { onAuthStateChanged, signInWithCustomToken, type User } from "firebase/auth";
import { auth } from "@/lib/firebase";
import { bootMark } from "@/lib/boot-timing";
import { LIFF_WARM_DELAY_MS } from "@/config/startup";
import { ID_TOKEN_REFRESH_MARGIN_SEC } from "@/config/line-login";
import { idTokenNeedsRefresh, lineCallback, withoutLineCallback } from "@/lib/line-login";
import type { Liff } from "@line/liff";

/**
 * LINE の SDK の読み込みと準備（liff.init）は、このページで1回だけ（Issue #277）。
 * ★招待状の入口では前もって始めておく★（warmLiff）「LINE でログイン」を押したとき、読み込みと準備を待たない。
 *   ★ログインが残っている人には読まない★（Issue #250。起動で LINE の SDK を読まない）。前もって始めるのは、
 *   Firebase のログインが無いと分かってからだけ。失敗したら、次に呼ばれたときにやり直す。
 */
let liffReady: Promise<Liff> | null = null;
function loadLiff(liffId: string): Promise<Liff> {
  liffReady ??= import("@line/liff")
    .then(async (m) => {
      await m.default.init({ liffId });
      bootMark("liff-init");
      return m.default;
    })
    .catch((e: unknown) => {
      liffReady = null;
      throw e;
    });
  return liffReady;
}

export type LiffPhase =
  | "booting"     // Firebase の永続セッション復元待ち
  | "liff-init"   // liff.init() 実行中
  | "line-login"  // LINE のログイン画面へリダイレクト中
  | "exchanging"  // カスタムトークン交換中
  | "ready"
  | "error";

/** 「LINE でログイン」を押して、LINE のログイン画面へ移った印。戻ってきたら続きを進める（無限リダイレクト対策も兼ねる） */
const LOGIN_ATTEMPT_KEY = "liff_login_attempted";
/** LINE の SDK の記録を消して、ログインし直した印（Issue #352。自動のやり直しは、そのタブで1回だけ） */
const RELOGIN_KEY = "liff_relogin_done";

/** ★LINE の SDK・Firebase の英語のエラー文は画面に出さない★（Issue #352） */
const MESSAGE = {
  cookie: "LINE ログインを完了できませんでした。LINE アプリ内から開き直すか、ブラウザの Cookie 設定をご確認ください。",
  cancelled: "LINE のログインが完了しませんでした。もう一度「LINE でログイン」を押してください。",
  initFailed: "LINE に接続できませんでした。電波のよい所で、もう一度お試しください。",
  // ほぼ確実に LIFF アプリの openid スコープ漏れ
  noIdToken: "LINE の ID トークンを取得できませんでした。LIFF アプリのスコープに openid が含まれているかご確認ください。",
  failed: "ログインに失敗しました。もう一度お試しください。",
} as const;

/**
 * sessionStorage の印を読む・置く・外す。置けたか（読みは、印があるか）を返す。
 * ★プライベートモード等で throw することがあるので必ず包む★ 使えない環境では、印が無いものとして動く。
 */
function flag(key: string, op: "get" | "set" | "clear"): boolean {
  try {
    if (op === "get") return sessionStorage.getItem(key) !== null;
    if (op === "set") sessionStorage.setItem(key, "1");
    else sessionStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

/**
 * LINE のログイン画面からの戻りのクエリ（code・error など）を URL から外す。to・liff.state は残す（lib/line-login.ts）。
 * ★SDK が読んだあと（liff.init のあと）で外す★ 外さないと、キャンセルの error が残って押し直しても失敗し続け、
 *   次の liff.login の戻り先にも二重に付く。
 */
function stripLineCallback() {
  const next = withoutLineCallback(window.location.href);
  if (next !== window.location.href) window.history.replaceState(window.history.state, "", next);
}

/**
 * press:  「LINE でログイン」を押した（エラーのあとの押し直しも）
 * resume: LINE のログイン画面から戻ってきた（押した印がある）。押し直さずに続ける（Issue #352）
 * auto:   useLiffAuth(true)。開いたら自動でログインする（従来の使い方）
 */
type FlowMode = "press" | "resume" | "auto";

/**
 * @param auto  true なら未ログイン時に自動で LINE へ飛ばす（従来の挙動）。
 *              false なら飛ばさず、返り値の login() が呼ばれたときだけ開始する。
 *              公開LP（/invitation）は false で使う。開いた瞬間に
 *              LINE へリダイレクトされると「招待状を読む」ができなくなる。
 *
 * ★LIFF ブラウザの外では、期限切れの ID トークンを送らない★（Issue #352）
 *   LINE アプリ内のブラウザ・Safari・Chrome では、SDK が ID トークン（約1時間）を端末に残し、期限が切れても取り直さない
 *   （ログイン済みの判定はアクセストークン（30日）だけ。lib/line-login.ts）。送ると LINE の確認に断られ続けるので、
 *   切れている（残りが ID_TOKEN_REFRESH_MARGIN_SEC を切った）ときと、サーバーに断られた（401）ときは、
 *   SDK の記録を消して（liff.logout）ログインし直す。
 *   ★自動のやり直しは、そのタブで1回だけ★（RELOGIN_KEY）。やり直したあとは期限を確かめずに送る
 *   （端末の時計がずれていて、新しいトークンを期限切れと見誤っても止まらない）。2回目も断られたらエラーを出す。
 *   ★LIFF ブラウザの中（liff.isInClient()）ではしない★ LINE が開くたびに新しいトークンを渡し、liff.login() も使えない。
 * ★LINE のログイン画面から戻ってきたら、押し直さずに続ける★（Issue #352）押した印（LOGIN_ATTEMPT_KEY）がある人だけ。
 *   印が無い人は、開いただけではログインを始めない（上の auto の説明）。
 * ★失敗したら、また押せるようにする★（started を戻す）。認証の失敗（401）のあとに押したら、記録を消してから始める。
 */
export function useLiffAuth(auto = true) {
  const [phase, setPhase] = useState<LiffPhase>("booting");
  const [user, setUser] = useState<User | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const started = useRef(false);
  /** 直前の失敗が、サーバーに断られた（401）ものか */
  const lastAuthFailure = useRef(false);
  /** LINE のログイン画面へ移る直前に true（「戻る」で帰ってきたときに、入口を押せる状態に戻すため） */
  const leaving = useRef(false);

  const runLiffFlow = useCallback(async (mode: FlowMode) => {
    const fail = (text: string, authFailure = false) => {
      lastAuthFailure.current = authFailure;
      started.current = false;
      setMessage(text);
      setPhase("error");
    };

    const liffId = process.env.NEXT_PUBLIC_LIFF_ID;
    if (!liffId) {
      fail("NEXT_PUBLIC_LIFF_ID が設定されていません");
      return;
    }

    const forceRelogin = mode === "press" && lastAuthFailure.current;
    if (mode === "press") {
      // 押した人は、前の印に引きずられない（途中でやめた印・自動のやり直しの印を外して、最初から）
      flag(LOGIN_ATTEMPT_KEY, "clear");
      flag(RELOGIN_KEY, "clear");
    }
    // SDK が読んだあとで URL から外すので、戻りの種類は先に控える
    const callback = lineCallback(window.location.search);

    try {
      setPhase("liff-init");

      // ★SSR で評価されないよう動的 import する★（入口で前もって始めていれば、それを待つだけ）
      let liff: Liff;
      try {
        liff = await loadLiff(liffId);
      } catch (e) {
        // LINE の画面でキャンセルして戻った（error 付き）ときも、liff.init が失敗する
        stripLineCallback();
        flag(LOGIN_ATTEMPT_KEY, "clear");
        if (callback === "error") {
          console.warn("[liff] LINE のログインが完了しませんでした", e);
          fail(MESSAGE.cancelled);
        } else {
          console.error("[liff] liff.init に失敗しました", e);
          fail(MESSAGE.initFailed);
        }
        return;
      }
      stripLineCallback();
      const inClient = liff.isInClient();

      const goLogin = () => {
        flag(LOGIN_ATTEMPT_KEY, "set");
        leaving.current = true;
        setPhase("line-login");
        liff.login({ redirectUri: withoutLineCallback(window.location.href) });
      };
      /** SDK の記録（期限切れの ID トークンを含む）を消して、LINE のログインをやり直す。ページごと移る */
      const relogin = () => {
        liff.logout();
        goLogin();
      };

      if (!liff.isLoggedIn()) {
        if (flag(LOGIN_ATTEMPT_KEY, "get")) {
          flag(LOGIN_ATTEMPT_KEY, "clear");
          // LINE の画面を途中でやめて帰ってきた: エラーは出さず、入口に戻して押せるようにする
          if (mode === "resume" && callback === "none") {
            started.current = false;
            setPhase("ready");
            return;
          }
          // ★無限リダイレクト対策★
          // Cookie がブロックされている等で戻ってきても未ログインのままの場合、
          // もう一度はリダイレクトせずエラーを見せる。
          fail(MESSAGE.cookie);
          return;
        }
        goLogin();
        return; // ここでページごと遷移する
      }

      flag(LOGIN_ATTEMPT_KEY, "clear");

      // 直前にサーバーに断られた人が押し直した: 同じトークンを送らず、記録を消してから始める（戻ってきたあとは、やり直さない）
      if (forceRelogin && !inClient) {
        flag(RELOGIN_KEY, "set");
        relogin();
        return;
      }

      const idToken = liff.getIDToken();
      if (!idToken) {
        fail(MESSAGE.noIdToken);
        return;
      }

      // 期限切れ（残りわずか）なら、送らずにログインし直す（上の★。自動は1回だけ・LIFF ブラウザではしない）
      const canRelogin = !inClient && !flag(RELOGIN_KEY, "get");
      if (canRelogin && idTokenNeedsRefresh(idToken, Date.now(), ID_TOKEN_REFRESH_MARGIN_SEC) && flag(RELOGIN_KEY, "set")) {
        console.warn("[liff] ID トークンの期限が切れているので、ログインし直します");
        relogin();
        return;
      }

      setPhase("exchanging");
      const res = await fetch("/api/auth/line", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; customToken?: string; message?: string };
      bootMark("auth-line");

      if (!res.ok || !data.ok || !data.customToken) {
        // サーバーに断られた（期限を見逃した・端末の時計が遅れている など）: 1回だけ、記録を消してやり直す
        if (res.status === 401 && canRelogin && flag(RELOGIN_KEY, "set")) {
          console.warn("[liff] サーバーに断られたので、ログインし直します");
          relogin();
          return;
        }
        fail(data.message ?? MESSAGE.failed, res.status === 401);
        return;
      }

      // 入れたら、自動のやり直しの印を外す（このタブで、また期限が切れたときにやり直せるように）
      flag(RELOGIN_KEY, "clear");
      lastAuthFailure.current = false;
      // 成功すると onAuthStateChanged が発火して phase が ready になる
      await signInWithCustomToken(auth, data.customToken);
    } catch (e) {
      console.error("[liff] ログインに失敗しました", e);
      fail(MESSAGE.failed);
    }
  }, []);

  useEffect(() => {
    return onAuthStateChanged(auth, (u) => {
      setUser(u);

      if (u) {
        bootMark("firebase-login");
        // 既にセッションが残っていれば LIFF を経由せず即座に入れる
        setPhase("ready");
        return;
      }
      if (!auto) {
        // ログインを進めている間は、画面の段階を戻さない
        if (started.current) return;
        // ★LINE のログイン画面から戻ってきた（押した印がある）ら、押し直さずに続ける★（上の★）
        if (flag(LOGIN_ATTEMPT_KEY, "get")) {
          started.current = true;
          void runLiffFlow("resume");
          return;
        }
        setPhase("ready");   // 未ログインのまま操作可能な状態
        // ログインが無いと分かったので、LINE の SDK を前もって読み込み・準備しておく（上の loadLiff の★）
        const liffId = process.env.NEXT_PUBLIC_LIFF_ID;
        if (liffId) window.setTimeout(() => void loadLiff(liffId).catch(() => {}), LIFF_WARM_DELAY_MS);
        return;
      }
      if (started.current) return;
      started.current = true;
      void runLiffFlow("auto");
    });
  }, [runLiffFlow, auto]);

  // ★LINE のログイン画面から「戻る」で帰ってきた（ページが bfcache から戻った）ら、入口を押せる状態に戻す★
  //   そのままだと「LINE に接続しています…」のまま止まる（ページの状態が、LINE へ移る直前のまま戻るため）
  useEffect(() => {
    const onPageShow = (e: PageTransitionEvent) => {
      if (!e.persisted || !leaving.current) return;
      leaving.current = false;
      started.current = false;
      flag(LOGIN_ATTEMPT_KEY, "clear");
      setPhase("ready");
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  /** 明示的にログインを開始する。ボタンの onClick から呼ぶ（エラーのあとの押し直しも） */
  const login = useCallback(() => {
    if (started.current) return; // 進めている間は二重に始めない（失敗したら fail が戻す）
    started.current = true;
    setMessage(null);
    void runLiffFlow("press");
  }, [runLiffFlow]);

  const retry = useCallback(() => {
    started.current = true;
    setMessage(null);
    setPhase("booting");
    void runLiffFlow("press");
  }, [runLiffFlow]);

  return { phase, user, message, retry, login };
}
