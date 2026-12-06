import type { BoundingBox } from "@/types/faces";

/** 人ごとのまとめの、新しい顔1枚（Issue #326） */
export type FaceSample = {
  id: string;
  imageUrl: string;
  boundingBox: BoundingBox;
  autoMatched: boolean;
  similarity: number;
};

/** 紐付いた人1人分のまとめ。名前は返さない（画面が名簿と uid で突き合わせる） */
export type FacePerson = {
  uid: string;
  count: number;
  autoCount: number;
  samples: FaceSample[];
};

export type FacePeopleResponse = {
  people: FacePerson[];
  matchedTotal: number;
  autoTotal: number;
  ignoredCount: number;
  autoIgnoredCount: number;
};
