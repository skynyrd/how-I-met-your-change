import { useCallback, useState } from "react";

/**
 * A reader preference kept in this browser (per viewer, best effort):
 * storage can be missing or blocked, and the page works without it.
 */
export function usePref<T extends string | number>(
  key: string,
  parse: (raw: string) => T | null,
): [T | null, (v: T | null) => void] {
  const [value, setValue] = useState<T | null>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? null : parse(raw);
    } catch {
      return null;
    }
  });
  const set = useCallback(
    (v: T | null) => {
      setValue(v);
      try {
        if (v === null) localStorage.removeItem(key);
        else localStorage.setItem(key, String(v));
      } catch {}
    },
    [key],
  );
  return [value, set];
}
