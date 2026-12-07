---
paths:
  - "app/web/src/lib/{media,media-url,upload-queue,image,r2-server,original-status}.ts"
  - "app/web/src/hooks/useUpload.ts"
  - "app/web/src/components/guestbook/**"
  - "app/web/src/components/screen/**"
  - "app/web/src/app/api/{uploads,hooks,faces}/**"
  - "app/web/src/config/limits.ts"
  - "app/web/next.config.ts"
  - "infra/workers/**"
---

# 写真・動画

## 二段階アップロード
1. **投稿時（軽量版）**: ブラウザで長辺 1920px・JPEG 品質 0.8・1.5MB 以下に縮める（`src/lib/image.ts`。圧縮ライブラリの Worker は `/vendor/` から自前配信し、パッケージを上げたら `cd app/web && node scripts/vendor-sync.mjs`）→ `presign {kind:"thumb"}` → 公開バケットへ PUT。原本はキーの予約だけ（`reserveOnly`）。署名付き URL は保存しない。
2. **あとから手動（原本）**: 端末の IndexedDB（`src/lib/upload-queue.ts`）に置いた原本を `presign {kind:"original"}` → 非公開バケットへ EXIF 付きのまま PUT → `attachOriginal`（トランザクション）。
3. **Worker（`infra/workers/exif-stripper`、2分ごと）**: EXIF を落として公開バケットへ複製（`Cache-Control: public, max-age=31536000, immutable`）→ webhook で `originalStatus` を `published` か `skipped` にする。

- **ゲストに見える言葉は「軽量版」「高画質版」だけ**（Issue #272。「本アップロード」「本体」「端末に保存」「低画質版」は使わない）。写真付きで初めて投稿したときだけ「写真は2回に分けて届けます」（`PhotoIntroSheet`。見た印は `guestPrivate.photoIntroSeen`）を出し、帯（`UploadStatusBar`）の「なぜ2回？」からもう一度出せる。投稿の直後は「投稿しました（軽量版）」を 2.5 秒（`POSTED_TOAST_MS`）。
- 原本の状態: `pending | uploaded | published | skipped | failed | unavailable`。状態を足すなら `src/lib/original-status.ts` の `QUALITY`（マイページの画質マーク）と `MediaLightbox` の `ORIGINAL_NOTE` を両方更新する（漏れると型エラーになる作り）。写真のマスに画質のバッジは出さない（Issue #128）。
- 原本として受け付けるのは jpeg / png / webp だけ（Worker の `formats.ts` が処理できるもの。それ以外は presign が拒否する）。Worker も HEIC・HEIF・AVIF は公開せず隔離する。
- 1投稿のメディアは最大 4 件。上限: 原本 24MiB（`MAX_ORIGINAL_BYTES`）、軽量版と動画 8MiB（`MAX_THUMB_BYTES`）。動画は圧縮せず `kind:"thumb"` で1回だけ送る。
- IndexedDB の `DB_VERSION` を上げない（ゲストの端末に残った未送信の原本がすべて消える）。原本のバイト列は Blob ではなく ArrayBuffer で持つ（WebKit の不具合対策）。

## 一覧用の小さい版（Issue #251）
- 投稿・編集のとき、端末で軽量版から feed（長辺 828px・q0.72）と grid（400px・q0.7）を、動画からは1枚目の画像（poster。400px）を canvas で作り、軽量版と同じ公開バケットに送る（`makeImageVariants`・`makeVideoPoster`・`uploadVariants`）。**作れない・送れないときも投稿は止めず、表示は軽量版に落ちる。**
- キーは軽量版のキーから決まる `u/{uid}/t/{uuid}__{feed|grid|poster}.jpg`（`src/lib/media-variants.ts` の `variantKey`。テストあり）。presign は `variantOf`（本人の軽量版のキー）と `variant` を受け、キーはサーバーが決める。JPEG・1MiB（`MAX_VARIANT_BYTES`）まで。編集の API も `variantKey(storagePath, …)` と一致するものだけを受け付ける。
- 大きさ・画質は `MEDIA_VARIANTS` の1か所（`ops.mjs media backfill-variants` も同じものを読む）。投稿の削除・写真を外す編集で、小さい版も消す（`media-delete-server.ts`）。
- `Cache-Control: public, max-age=31536000, immutable` は Cloudflare のルール（レスポンスヘッダーの変換）で公開バケットのドメインに付ける（オーナー。ブラウザのアップロードでは付けない）。backfill と Worker は自分で付ける。

## 写真の下絵（Issue #253）
- 投稿・編集のとき、端末で写真（作り直した軽量版）・動画（ポスター）から長辺 16px の JPEG を作り、data URL のまま `MediaItem.placeholder` に入れる（`image.ts` の `placeholderFrom`・`makePosterPlaceholder`）。品質 0.5 → 0.3 → 0.15 と下げ、1024 文字を超えたら入れない。
- **形と長さは3か所で同じ**: `media-variants.ts` の `isPlaceholder`（`PLACEHOLDER_MAX_CHARS`）・投稿の編集の API・Rules の `okPlaceholder`（`data:image/jpeg;base64,` で始まる 1024 文字以下）。片方だけ変えない。
- 表示は `PlaceholderImage`（タイムライン・投稿の詳細の `MediaGrid`、ギャラリーの格子）: 下絵を `blur(16px)`・`scale(1.1)` で敷き、本物が読めたら 200ms（`PLACEHOLDER_FADE_MS` ⇔ クラスの `duration-200`）で重ね、そのあと下絵を外す。下絵の無い投稿は今までどおり。
- 今ある投稿は `ops.mjs media backfill-variants` が下絵も作る（feed・grid があるものは下絵だけ。動画はポスターがあるものだけ）。

## 会場の電波テスト（Issue #256。管理者用 /admin/venue-test）
- 読む写真は公開バケットの `test/venue/fixtures/`（`ops.mjs venue-test fixtures` が置く。大きさは `config/venue-test.ts` とぴったり同じ）。送るダミーは公開バケットの `test/venue/up/{uuid}.jpg`（`/api/admin/venue-test/upload` がキーを決めて署名し、測り終わったら同じ API の DELETE で消す。`VENUE_UPLOAD_KEY_RE` に合うキーしか消さない）。**本番の投稿の `u/` には触れない。** 消し忘れはバケットのライフサイクル（`test/venue/up/` を1日で消す。オーナーが設定）で消える。

## キーとバケット
- 軽量版 `u/{uid}/t/{uuid}.{ext}`（公開バケット `wedding-media`）、原本 `u/{uid}/o/{uuid}.{ext}`（非公開バケット `wedding-originals`）。バケットはサーバーが `kind` から決め、クライアントには選ばせない。
- 原本と Worker のマーカー（`_linked/`・`_pending/`・`_failed/`・`_skipped/`）を消さない。Worker は原本を移動も削除もしない（原本の削除は Issue #159 で、運用が始まってから決める）。
- 公開バケットの写真（軽量版 `t/` と高画質版の複製 `o/`）は、投稿の削除と、写真を外す編集のときにサーバーが消す（`src/lib/media-delete-server.ts`。Issue #122）。消すキーは Firestore に保存された値だけ（クライアントから受け取らない）、`deletePublicObjects()` はバケットを公開バケットに固定し `ownsKey()` を通す。本人のほかの投稿（新しい順に 300 件）とアイコンが同じキーを使っていれば消さない。
- 高画質版は、消す**前**に `deletedMedia/{キーの SHA-256}` に印を置く。webhook はこの印を見て、処理中の Worker が置き直した複製を消し 200 を返す（順番を入れ替えると、削除のあとに複製が残る）。エミュレーターでは R2・Rekognition を呼ばない。
- 片方だけ変えない: `MAX_ORIGINAL_BYTES` ⇔ `wrangler.toml` の `MAX_BYTES`、webhook の `KEY_RE` ⇔ Worker の `ORIGINAL_KEY_RE`、Worker の `WEBHOOK_SECRET` ⇔ Vercel の `WORKER_WEBHOOK_SECRET`。

## 表示
- URL は `src/lib/media-url.ts` だけで作る: `feedSrc`（タイムライン・投稿の詳細の一覧。828px）、`gridSrc`（ギャラリーの格子・小さいサムネイル。400px）、`posterSrc`（動画の1枚目の画像。一覧では動画本体を読まない）、`thumbSrc`（軽量版。全画面の下敷き・動画の本体）、`bestSrc`（拡大・投影。公開済みなら原本）、`originalSrc`（`published` のときだけ）、`keyUrl`、`rehost`（旧ドメインの URL の付け替え）。Firestore の `url` / `originalUrl` を直接使わない。
- `next/image` はすべて `unoptimized`（next.config.ts）。軽くしたいときは `/_next/image` を戻さず、アップロード時に小さい版を作る方向で考える。
- `/screen` の写真は意図して `<img>`（遅延と画質のため）。
- 配信元のホストを足すときは `src/lib/csp.ts` の `img-src` / `media-src` に足す。
- 公開バケットは、Cloudflare の WAF で Referer がサイトでない読み込みを拒否する案がある（Issue #123。`docs/security/media-referer.md`。置くのはオーナー）。**サーバーから公開 URL を読むときは `MEDIA_FETCH_REFERER`（`src/config/media-access.ts`）を Referer に付ける**（`fetchImageBytes` が付けている。付け忘れると、ルールを置いた瞬間に顔検出が止まる）。公開 URL を外部のサービス（AI など）に渡して読ませる作りにしない（Referer が付かない）。

## 顔検出
- 投稿のあと `/api/faces/detect {postId}` を待たずに呼ぶ。サーバーは 202 を返してから Rekognition で処理する。
- 失敗時に posts へ書くのは定型文だけ（posts はゲストも読める）。詳細は `console.error` で Sentry へ。
- 顔とみなす基準（Issue #343。`src/config/faces.ts`・判定は `lib/face-standard.ts` の `faceStandardIssue`）: 確度 99.9 以上・左右 45 度以内が共通。顔の幅（向きを直した軽量版の px）50px 以上はそれだけで顔、40〜49px は一番大きい顔との比 0.5 以上かつシャープさ 20 以上（測っていなければ `unmeasured` で外す）、40px 未満は外す。80px 未満の切り抜きは 160px に拡大してから照合する（`cropFace`）。照合の類似度は 80。これらを変えるときは、誤判定時の影響（別人に写真が紐付く／名寄せされない顔が増える）を PR に書く。
- 再判定（`/api/admin/faces/retry`）と再スキャン（`/api/faces/detect` の `scan`）は、続きの位置（`cursor`。作成日時の秒・ナノ秒と ID）で新しい順に少しずつ進み、画面が `cursor` が null になるまで1本ずつ呼ぶ。1回の処理は `FACE_JOB_BUDGET_MS` で区切る。再スキャンは状態で絞らず全投稿を読み、`done` / `skipped` だけを飛ばす（状態が未設定の投稿を拾うため）。
- 再判定は2段（Issue #343）: `phase: "unmatched"`（未処理を照合し、基準未満を自動で無視）を最後まで回してから、`phase: "ignored"`（`autoIgnored` の顔だけを今の基準で見直し、合えば未処理に戻してその場で照合。合わなければ理由を付け直す。手で無視した顔には触らない）。
- 再判定は、基準未満の既存の顔を `matchedGuestId: "ignored"` にし、`autoIgnored`・`ignoredReason`・`ignoredAt` を付ける。手で触ったら自動の印を外し、未処理に戻したときは `ignoreExempt: true`（次の再判定で無視し直さない）。顔の写真の URL は `createFaceImageResolver`（投稿の `storagePath` から。無ければ `rehost`）で組む（学習も同じ）。
- 写りの値（Issue #342。`faces.metrics`。`lib/face-metrics.ts`）: シャープさ・明るさ・向き（yaw/pitch/roll）・確度（丸めない）・顔の幅と写真の幅（向きを直した軽量版の px）・一番大きい顔との比・`measuredAt`。検出（`processPost`）は値を付け、基準に合わない顔も信頼度 90 以上・幅 40px 以上（`FACE_RECORD_MIN_*`）なら自動で無視（理由つき）として記録する。測り直し（`/api/admin/faces/measure`）は検出済み（`faceDetectionStatus == "done"`）の投稿だけを DetectFaces し直し、今の記録と IoU 0.5 以上で突き合わせて **`metrics` だけ**を書く（紐付け・無視・学習は変えない）。突き合わない顔は `ignoredReason: "held"`（保留）で作る。新しい ID は `{postId}_{mediaIndex}_{n}`（`nextFaceNumber`。投稿の編集が末尾の n で付け替えるため）。
- 「処理済み」は人ごとの一覧（Issue #326）: 人ごとのまとめ（件数・自動の件数・新しい顔を数枚・無視の件数）は `/api/admin/faces/people` がサーバーで全件から作る（画面から読むと Rules の 300 件の上限で切れ、ID 順の先頭の人しか出ない）。名前は返さず、画面が名簿と突き合わせる。行を広げたら `useGuestFaces` で `matchedGuestId == uid`（無視は `== "ignored"`）を新しい順に 300 件まで読む。未処理の本当の件数は `/api/admin/faces/stats`（サーバーの `count()`）。
