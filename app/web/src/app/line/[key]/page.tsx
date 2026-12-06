import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { keyMatches } from "@/lib/line-friend";
import { lineFriendKey, lineOfficialAccount } from "@/lib/line-friend-server";
import { LINE_FRIEND_DESCRIPTION, LINE_FRIEND_DESCRIPTION_LINES, LINE_FRIEND_FALLBACK_TITLE } from "@/config/line-friend";
import { AutoOpen } from "./AutoOpen";

/**
 * 公式 LINE の友だち追加のページ（/line/<鍵>）。
 *
 * おふたりがトークでこの URL を送ると、プレビューに公式アカウントのトプ画と名前が出る（lin.ee のままだと、
 * LINE の「友だち募集中」の緑の画像になる）。開くと、そのまま友だち追加の画面へ移る（AutoOpen）。
 *
 * ★ほかのページと違い、サーバーコンポーネント★ プレビューのタイトルと画像（OGP）は、サーバーが HTML に
 *   入れないと LINE に届かない（generateMetadata はサーバーコンポーネントだけ）。動くところは AutoOpen だけ。
 * ★鍵が合わなければ 404★（鍵は Vercel の環境変数 LINE_FRIEND_PAGE_KEY。config/line-friend.ts の★）。
 *   鍵を確かめる前に LINE を呼ばない。
 * ★ページ本体も generateMetadata と同じ読み込み（accountFor）を待つ★ 待たないと、メタ情報が <head> ではなく
 *   <body> の後ろに流し込まれることがある（Next.js の streaming metadata。プレビューを作る側の多くは <head> しか見ない）。
 *   同じものを待つので、LINE の応答が遅くても <head> に入る（LINE の応答を 2.5 秒遅らせ、未知の User-Agent で確かめた）。
 * ★ログインは要らない★ まだ登録していない人に送るページなので。出すのは LINE で誰でも見られる
 *   公式アカウントの名前とトプ画だけで、ゲストの情報は読まない。
 */

async function accountFor(params: PageProps<"/line/[key]">["params"]) {
  const { key } = await params;
  if (!keyMatches(key, lineFriendKey())) return { ok: false as const };
  return { ok: true as const, account: await lineOfficialAccount() };
}

export async function generateMetadata({ params }: PageProps<"/line/[key]">): Promise<Metadata> {
  const r = await accountFor(params);
  if (!r.ok) return {};
  const title = r.account?.displayName ?? LINE_FRIEND_FALLBACK_TITLE;
  const images = r.account?.pictureUrl ? [{ url: r.account.pictureUrl, alt: title }] : undefined;
  return {
    title,
    description: LINE_FRIEND_DESCRIPTION,
    robots: { index: false, follow: false },
    openGraph: { type: "website", title, description: LINE_FRIEND_DESCRIPTION, images },
    twitter: { card: "summary", title, description: LINE_FRIEND_DESCRIPTION, images },
  };
}

export default async function LineFriendPage({ params }: PageProps<"/line/[key]">) {
  const r = await accountFor(params);
  if (!r.ok) notFound();
  const account = r.account;

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-stone-50 px-6 py-12 text-center text-stone-900">
      {account ? (
        <>
          {account.pictureUrl && (
            // ★<img> のまま★ 画像最適化（/_next/image）は使わない決まり（CLAUDE.md ルール 9）。LINE のトプ画を直接読む
            // eslint-disable-next-line @next/next/no-img-element
            <img src={account.pictureUrl} alt="" width={96} height={96} className="h-24 w-24 rounded-full object-cover" />
          )}
          <h1 className="mt-5 font-serif text-xl">{account.displayName}</h1>
          <p className="mt-3 text-sm leading-relaxed text-stone-500">
            {LINE_FRIEND_DESCRIPTION_LINES.map((line) => (
              <span key={line} className="inline-block">
                {line}
              </span>
            ))}
          </p>
          <a
            href={account.addFriendUrl}
            className="mt-8 inline-flex min-h-[var(--inv-tap)] touch-manipulation items-center justify-center rounded-full bg-stone-900 px-8 text-base font-semibold text-white hover:bg-stone-700"
          >
            友だち追加する
          </a>
          <p className="mt-4 text-xs text-stone-500">画面が切り替わらないときは、ボタンを押してください。</p>
          <AutoOpen href={account.addFriendUrl} />
        </>
      ) : (
        <>
          <h1 className="font-serif text-xl">{LINE_FRIEND_FALLBACK_TITLE}</h1>
          <p className="mt-3 text-sm leading-relaxed text-stone-500">ただいま表示できません。少し時間をおいて、開き直してください。</p>
        </>
      )}
    </main>
  );
}
