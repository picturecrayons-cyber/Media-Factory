import { useCallback, useEffect, useRef, useState } from "react";
import { loadTick, loadTicks, saveTick, saveTicks } from "@/lib/bridge/tick-persist";

/** Boolean tick restored pre-ticked on return; every change is saved.
 *  When the key changes (navigating between titles) the destination
 *  title's saved tick is restored, never the previous title's. */
export function usePersistedTick(key: string): [boolean, (value: boolean) => void] {
  const [value, setValue] = useState(() => loadTick(key));
  const keyRef = useRef(key);
  useEffect(() => {
    if (keyRef.current !== key) {
      keyRef.current = key;
      setValue(loadTick(key));
    }
  }, [key]);
  const set = useCallback(
    (next: boolean) => {
      setValue(next);
      saveTick(key, next);
    },
    [key],
  );
  return [value, set];
}

/** List of ticked items restored on return; every change is saved.
 *  Key changes restore the destination title's ticks. */
export function usePersistedTicks(
  key: string,
  allowed: readonly string[],
): [string[], (updater: (current: string[]) => string[]) => void] {
  const [values, setValues] = useState<string[]>(() => loadTicks(key, allowed));
  const keyRef = useRef(key);
  const allowedRef = useRef(allowed);
  allowedRef.current = allowed;
  useEffect(() => {
    if (keyRef.current !== key) {
      keyRef.current = key;
      setValues(loadTicks(key, allowedRef.current));
    }
  }, [key]);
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
