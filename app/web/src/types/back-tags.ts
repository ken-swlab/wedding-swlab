/** 裏のタグ（config/back-tags.ts）。管理画面だけで使う */
export type BackTag = {
  id: string;
  label: string;
  /** 並び順（承認後の写真の優先順。上ほど優先） */
  order: number;
};

/** GET /api/admin/back-tags の応答の1件。count は付いている人数（guestAdmin.backTags） */
export type BackTagWithCount = BackTag & { count: number };
