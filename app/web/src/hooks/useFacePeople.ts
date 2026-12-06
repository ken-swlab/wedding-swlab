"use client";
import { useCallback, useEffect, useState } from "react";
import { getJson } from "@/lib/api-client";
import type { FacePeopleResponse } from "@/types/face-people";

/** 処理済みの顔の、人ごとのまとめ（Issue #326。/api/admin/faces/people） */
export function useFacePeople(enabled: boolean) {
  const [data, setData] = useState<FacePeopleResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(() => {
    getJson<FacePeopleResponse>("/api/admin/faces/people")
      .then((r) => { setData(r); setError(null); })
      .catch((e) => setError(e instanceof Error ? e.message : "読み込みに失敗しました"));
  }, []);

  useEffect(() => { if (enabled) reload(); }, [enabled, reload]);

  return { data, loading: enabled && data === null && error === null, error, reload };
}
