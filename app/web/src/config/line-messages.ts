/**
 * 公式 LINE（Messaging API）から送る通知の文面（Issue #168）。
 *
 * ★文面（テンプレート）と差し込みの値を分ける★ ここは文面だけ。差し込みの値が要るときは送信係
 *   （src/lib/line-notify-server.ts）が組み立てて渡す（いまの通知に差し込みは無い）。
 * ★本名・アレルギー・出欠などの個人情報を文面に入れない★ 通知は LINE のトーク一覧や
 *   ロック画面にも出る。差し込みに使ってよいのは、誰に見えても困らない値（URL など）だけ。
 * ★新郎新婦の名前・日付・会場を書かない★（公開リポジトリ。CLAUDE.md ルール 4a）
 */

/** 通知の種類。アウトボックス（lineOutbox）の kind と重複防止のキーの先頭に使う */
export type LineNotifyKind = "approved" | "test" | "pendingApproval";

/**
 * ★ボタンを付けない★ ゲストブックへの入口は、トーク画面の下のリッチメニュー（「写真」＝/guestbook）にそろえる。
 *   文面ではそこへ案内する（入口を一つにして迷わせない）。
 */

/** 「承認されました」（承認したとき。app/api/admin/update-guest） */
export const APPROVED_MESSAGE = {
  /** 通知の一覧（トーク一覧・プッシュ通知）に出る文 */
  altText: "承認されました。メニューの「写真」からゲストブックに入れます",
  title: "承認されました",
  body: "ゲストブックが開きました。新郎新婦から、思い出の写真が届いています。トーク画面の下のメニューの「写真」から入れます。",
} as const;

/** 「テスト送信」の見出しの頭に付ける印。中身は「承認されました」と同じ（ゲストに届くものの見本にする） */
export const TEST_TITLE_PREFIX = "【テスト】";

/** 見出しと本文だけのカード（Flex Message。ボタンなし） */
function textCard(altText: string, title: string, body: string) {
  return {
    type: "flex",
    altText,
    contents: {
      type: "bubble",
      body: {
        type: "box",
        layout: "vertical",
        spacing: "md",
        contents: [
          { type: "text", text: title, weight: "bold", size: "lg" },
          { type: "text", text: body, wrap: true, size: "sm", color: "#57534e" },
        ],
      },
    },
  } as const;
}

/** 「承認されました」の Flex Message */
export function approvedFlexMessage() {
  return textCard(APPROVED_MESSAGE.altText, APPROVED_MESSAGE.title, APPROVED_MESSAGE.body);
}

/**
 * 「テスト送信」（管理画面の「自分にテスト送信」。app/api/admin/notify/test）。
 * ★宛先は押した管理者本人だけ★ ★中身は「承認されました」と同じで、見出しの頭に【テスト】★
 */
export function testFlexMessage() {
  return textCard(`${TEST_TITLE_PREFIX}${APPROVED_MESSAGE.altText}`, `${TEST_TITLE_PREFIX}${APPROVED_MESSAGE.title}`, APPROVED_MESSAGE.body);
}

/**
 * 「承認待ちのゲストがいます」（ゲストが初めて登録したとき、管理者＝新郎新婦へ。app/api/guest/register）。
 * ★名前を入れない★ 通知はロック画面にも出る。差し込むのは承認待ちの人数だけ。
 */
export const PENDING_APPROVAL_MESSAGE = {
  title: "承認待ちのゲストがいます",
  altText: (count: string) => `承認待ちのゲストがいます（${count} 人）`,
  body: (count: string) => `承認待ちが ${count} 人います。管理画面から承認できます。`,
} as const;

/** 「承認待ちのゲストがいます」の Flex Message。count … 承認待ちの人数（数字だけ） */
export function pendingApprovalFlexMessage(count: string) {
  return textCard(PENDING_APPROVAL_MESSAGE.altText(count), PENDING_APPROVAL_MESSAGE.title, PENDING_APPROVAL_MESSAGE.body(count));
}
