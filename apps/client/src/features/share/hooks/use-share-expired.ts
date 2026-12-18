import { useEffect, useState } from "react";

const MAX_TIMEOUT_MS = 2_147_483_647;

export function useShareExpired(expiresAt?: string | null) {
  const [, refresh] = useState(0);
  const expiration = expiresAt ? Date.parse(expiresAt) : null;

  useEffect(() => {
    if (expiration === null || expiration <= Date.now()) return;

    let timer: number;
    const checkExpiration = () => {
      const remaining = expiration - Date.now();
      if (remaining > 0) {
        timer = window.setTimeout(
          checkExpiration,
          Math.min(remaining, MAX_TIMEOUT_MS),
        );
      } else {
        refresh((value) => value + 1);
      }
    };
    checkExpiration();
    return () => window.clearTimeout(timer);
  }, [expiration]);

  return expiration !== null && expiration <= Date.now();
}
