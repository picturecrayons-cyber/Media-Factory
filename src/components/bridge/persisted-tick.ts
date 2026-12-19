import { useCallback, useState } from "react";
import { loadTick, loadTicks, saveTick, saveTicks } from "@/lib/bridge/tick-persist";

/** Boolean tick restored pre-ticked on return; every change is saved. */
export function usePersistedTick(key: string): [boolean, (value: boolean) => void] {
  const [value, setValue] = useState(() => loadTick(key));
  const set = useCallback(
    (next: boolean) => {
      setValue(next);
      saveTick(key, next);
    },
    [key],
  );
  return [value, set];
}

/** List of ticked items restored on return; every change is saved. */
export function usePersistedTicks(
  key: string,
  allowed: readonly string[],
): [string[], (updater: (current: string[]) => string[]) => void] {
  const [values, setValues] = useState<string[]>(() => loadTicks(key, allowed));
  const set = useCallback(
    (updater: (current: string[]) => string[]) => {
      setValues((current) => {
        const next = updater(current);
        saveTicks(key, next);
        return next;
      });
    },
    [key],
  );
  return [values, set];
}
