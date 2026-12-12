/** Only `/docs` and `/docs/<one encoded segment>` are valid pager targets; anything else falls back to the docs index. */
export function safeDocsHref(href: string): string {
  return /^\/docs(?:\/[A-Za-z0-9._~%-]+)?$/.test(href) ? href : '/docs';
}
