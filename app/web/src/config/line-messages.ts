/**
 * 公式 LINE（Messaging API）から送る通知の文面（Issue #168）。
 *
 * ★文面（テンプレート）と差し込みの値を分ける★ ここは文面だけ。差し込みの値が要るときは送信係
 *   （src/lib/line-notify-server.ts）が組み立てて渡す（承認待ちの人数と、登録したゲストの本名）。
 * ★本名・アレルギー・出欠などの個人情報を文面に入れない★ 通知は LINE のトーク一覧や
 *   ロック画面にも出る。差し込みに使ってよいのは、誰に見えても困らない値（URL など）だけ。
 *   例外は、管理者（新郎新婦）あての「承認待ちのゲストがいます」のカードの本文だけ：登録したゲストの本名を入れる
 *   （docs/product-decisions.md。2人は管理画面で本名を見られる）。★ロック画面・トーク一覧に出る altText には入れない★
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
 * ★altText（ロック画面・トーク一覧に出る文）には名前を入れない★ 人数だけ。横から見られても本名が出ないように。
 * ★カードの本文（トークを開いたときだけ見える）には、今回登録したゲストの本名だけを入れる★
 *   承認待ちの全員は並べない（過去の通知を開けば、誰が待っていたか分かるため）。
 *   名前が読めないとき（null）は、名前なしの文にする。
 */
export const PENDING_APPROVAL_MESSAGE = {
  title: "承認待ちのゲストがいます",
  altText: (count: string) => `承認待ちのゲストがいます（${count} 人）`,
  body: (count: string, name: string | null) =>
    name
      ? `${name} さんが登録しました。承認待ちは全部で ${count} 人です。管理画面から承認できます。`
      : `承認待ちが ${count} 人います。管理画面から承認できます。`,
} as const;

/**
 * 「承認待ちのゲストがいます」の Flex Message。
 * count … 承認待ちの人数（数字だけ）。name … 登録したゲストの本名（notifyGuestName を通したもの）か null。
 */
export function pendingApprovalFlexMessage(count: string, name: string | null) {
  return textCard(PENDING_APPROVAL_MESSAGE.altText(count), PENDING_APPROVAL_MESSAGE.title, PENDING_APPROVAL_MESSAGE.body(count, name));
}

/**
 * 通知に入れる名前の長さの上限（文字）。回答の姓・名はそれぞれ ANSWER_NAME_PART_MAX（20）文字までなので、
 * ふつうは届かない。★おかしなデータが入っていても、カードを長くしすぎないための安全弁★
 */
export const NOTIFY_NAME_MAX = 50;

/**
 * 通知に入れる名前を整える。文字列でない・空なら null（名前なしの文にする）。
 * ★制御文字（改行・タブなど）は空白に、書式文字（ゼロ幅・文字の向きを変える記号など）は取り除く★ 文面の見た目を崩させない。
 * 空白は1つにまとめ、NOTIFY_NAME_MAX を超えたら切って「…」を付ける。
 */
export function notifyGuestName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw
    .replace(/\p{Cc}/gu, " ")
    .replace(/\p{Cf}/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return null;
  const chars = Array.from(cleaned);
  return chars.length > NOTIFY_NAME_MAX ? `${chars.slice(0, NOTIFY_NAME_MAX).join("").trimEnd()}…` : cleaned;
}
