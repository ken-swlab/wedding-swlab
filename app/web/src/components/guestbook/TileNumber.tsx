/**
 * 写真のタイルの左上の順番（Issue #318・#319。投稿画面と編集画面で同じ見た目）。
 * 押す場所ではないので、× と同じ黒の半透明（テラコッタは使わない）。14px 以下なのでゴシック・tabular-nums。
 */
export function TileNumber({ n }: { n: number }) {
  return (
    <span className="pointer-events-none absolute left-1 top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-black/55 px-1 text-xs leading-none tabular-nums text-white">
      {n}
      <span className="sr-only">枚目</span>
    </span>
  );
}
