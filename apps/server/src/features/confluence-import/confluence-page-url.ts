export function buildPageUrl(
  appUrl: string,
  spaceSlug: string | undefined,
  pageSlugId: string,
): string {
  const prefix = appUrl.replace(/\/+$/, '');
  return spaceSlug
    ? `${prefix}/s/${spaceSlug}/p/${pageSlugId}`
    : `${prefix}/p/${pageSlugId}`;
}
