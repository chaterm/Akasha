const preloadErrors = new WeakSet<Error>();
const entryScriptSelector = 'script[type="module"][src]';
const reloadAttemptKey = "akasha:preload-reload-attempt";
const reloadCooldownMs = 60_000;

export function trackPreloadErrors() {
  window.addEventListener("vite:preloadError", (event) => {
    const { payload } = event as Event & { payload?: unknown };
    if (payload instanceof Error) preloadErrors.add(payload);
  });
}

export async function reloadForUpdatedAssets(
  error: unknown,
  signal: AbortSignal,
) {
  if (!(error instanceof Error) || !preloadErrors.has(error)) return;

  const entry = document.querySelector<HTMLScriptElement>(entryScriptSelector);
  if (!entry) return;

  const pageUrl = window.location.href;
  try {
    const response = await fetch(pageUrl, {
      cache: "no-store",
      redirect: "error",
      headers: { Accept: "text/html" },
      signal,
    });
    if (
      !response.ok ||
      !response.headers.get("content-type")?.includes("text/html")
    ) {
      return;
    }

    const html = new DOMParser().parseFromString(
      await response.text(),
      "text/html",
    );
    const nextEntry = html
      .querySelector(entryScriptSelector)
      ?.getAttribute("src");
    if (!nextEntry || new URL(nextEntry, pageUrl).href === entry.src) return;
    if (signal.aborted || window.location.href !== pageUrl) return;

    // A reload can land on an older replica during a rolling deployment.
    const now = Date.now();
    const lastAttempt = Number(sessionStorage.getItem(reloadAttemptKey));
    if (now - lastAttempt < reloadCooldownMs) return;

    sessionStorage.setItem(reloadAttemptKey, String(now));
    window.location.reload();
  } catch {
    // The page's error fallback remains available if recovery is unavailable.
  }
}
