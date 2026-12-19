/**
 * Git remote normalization for matching a repo to a home workspace manifest (docs/design/home-repo.md §2.2, §4.1).
 *
 * Every spelling of the same remote gives the same text, `host/path` in lower case: no scheme, no user, no port, no
 * `.git`, no trailing slash. `https://user@GitHub.com/Acme/Shop.git`, `git@github.com:acme/shop` and
 * `ssh://git@github.com:22/acme/shop.git` all become `github.com/acme/shop`. A remote that is a folder (a bare repo on
 * disk, used in tests and on shared drives) keeps its path with `/` separators: `C:\\git\\shop.git` becomes `c:/git/shop`.
 * Returns null for an empty value.
 */
export function normalizeRemote(input: string): string | null {
  const value = input.trim();
  if (!value) return null;
  let host = '';
  let rest = value;
  const url = /^([a-z][a-z0-9+.-]+):\/\/(?:[^/@]*@)?([^/]*)(\/.*)?$/i.exec(value);
  if (url) {
    const scheme = (url[1] ?? '').toLowerCase();
    if (scheme === 'file') {
      // file:///C:/git/shop.git -> C:/git/shop.git, file:///srv/git/shop.git -> /srv/git/shop.git
      rest = `${url[2] ?? ''}${url[3] ?? ''}`.replace(/^\/(?=[a-z]:)/i, '');
    } else {
      host = (url[2] ?? '').replace(/:\d*$/, '');
      rest = url[3] ?? '';
    }
  } else if (!/^[a-z]:[\\/]/i.test(value)) {
    const scp = /^(?:[^@/\\\s]+@)?([^:/\\\s]{2,}):(.*)$/.exec(value);
    if (scp) {
      host = scp[1] ?? '';
      rest = scp[2] ?? '';
    }
  }
  const pathPart = rest
    .replace(/\\/g, '/')
    .replace(/\/{2,}/g, '/')
    .replace(/^\/+(?=[^/])/, host ? '' : '/')
    .replace(/\/+$/, '')
    .replace(/\.git$/i, '')
    .replace(/\/+$/, '');
  const text = host ? `${host}/${pathPart.replace(/^\/+/, '')}` : pathPart;
  const normalized = text.toLowerCase();
  return normalized && normalized !== '/' && !normalized.endsWith('/') ? normalized : null;
}

/** True when the two folder names are the same on this platform (Windows and macOS ignore case). */
export function sameFolderName(left: string, right: string, platform: NodeJS.Platform = process.platform): boolean {
  return platform === 'win32' || platform === 'darwin' ? left.toLowerCase() === right.toLowerCase() : left === right;
}
