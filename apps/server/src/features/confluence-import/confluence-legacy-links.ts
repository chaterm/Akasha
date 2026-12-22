import type { CheerioAPI } from 'cheerio';

export function prefixConfluenceLegacyLinks(
  $: CheerioAPI,
  legacyLinkPrefix: string,
): void {
  const prefix = legacyLinkPrefix.trim().replace(/\/+$/, '');
  if (!prefix) return;

  $('a[href]').each((_, el) => {
    const $a = $(el);
    const href = $a.attr('href')?.trim() ?? '';
    if (!href || /^(?:https?:|\/\/|mailto:|#|\/api\/)/i.test(href)) return;

    const legacyPath = href.startsWith('/') ? href : `/${href}`;
    if (
      !/^\/(?:pages\/viewpage\.action(?:[?#]|$)|display(?:\/|$))/i.test(
        legacyPath,
      )
    ) {
      return;
    }

    $a.attr('href', `${prefix}${legacyPath}`);
  });
}

export function detectConfluenceLegacyLinkPrefix(
  $: CheerioAPI,
): string | undefined {
  const candidates: string[] = [];
  $('[data-base-url]').each((_, el) => {
    const value = $(el).attr('data-base-url')?.trim();
    if (value) candidates.push(value);
  });
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href')?.trim() ?? '';
    if (!/^https?:\/\//i.test(href)) return;
    try {
      const url = new URL(href);
      if (
        /^\/(?:pages\/|display\/|download\/attachments\/|rest\/|spaces\/)/i.test(
          url.pathname,
        ) ||
        url.searchParams.has('createDialogSpaceKey')
      ) {
        candidates.push(url.origin);
      }
    } catch {
      // Ignore malformed links in exported HTML.
    }
  });

  return candidates.find((value) => /^https?:\/\//i.test(value));
}
