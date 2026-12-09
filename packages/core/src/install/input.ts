/**
 * Classifies what the owner pasted into the quick-install box. Pure: nothing is fetched or run here.
 */

export interface GithubRef {
  owner: string;
  repo: string;
  ref?: string;
  subpath?: string;
}

export type DetectedInput =
  | ({ type: 'github' } & GithubRef)
  | { type: 'raw'; url: string; name: string; repo?: Required<Pick<GithubRef, 'owner' | 'repo' | 'ref'>> }
  | { type: 'npx'; command: string }
  | { type: 'mcp-json'; json: string }
  | { type: 'path'; path: string }
  | { type: 'unknown'; reason: string };

const NAME = /^[A-Za-z0-9._-]+$/;
const HINT = 'Paste a GitHub URL, a SKILL.md link, an npx command or MCP JSON.';

function isLoopback(host: string): boolean {
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
}

function githubFromUrl(url: URL): DetectedInput | null {
  const parts = url.pathname.split('/').filter(Boolean);
  const owner = parts[0];
  const repo = parts[1]?.replace(/\.git$/, '');
  if (!owner || !repo || !NAME.test(owner) || !NAME.test(repo)) return null;
  if (parts.length === 2) return { type: 'github', owner, repo };
  const kind = parts[2];
  const ref = parts[3];
  if ((kind === 'tree' || kind === 'blob') && ref) {
    const rest = parts.slice(4).join('/');
    if (kind === 'tree') return { type: 'github', owner, repo, ref, ...(rest ? { subpath: rest } : {}) };
    if (!rest) return null;
    return {
      type: 'raw',
      url: `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${rest}`,
      name: parts[parts.length - 1] ?? rest,
      repo: { owner, repo, ref },
    };
  }
  return null;
}

function rawFromUrl(url: URL): DetectedInput | null {
  const parts = url.pathname.split('/').filter(Boolean);
  const last = parts[parts.length - 1] ?? '';
  if (!/\.(md|mdc|markdown)$/i.test(last)) return null;
  const owner = parts[0];
  const repo = parts[1];
  const ref = parts[2];
  const github = url.hostname === 'raw.githubusercontent.com' && owner && repo && ref ? { owner, repo, ref } : undefined;
  return { type: 'raw', url: url.toString(), name: last, ...(github ? { repo: github } : {}) };
}

export function detectInput(text: string): DetectedInput {
  const value = text.trim();
  if (!value) return { type: 'unknown', reason: 'Nothing to install: the input is empty.' };
  if (value.startsWith('{')) {
    try {
      JSON.parse(value);
      return { type: 'mcp-json', json: value };
    } catch {
      return { type: 'unknown', reason: 'The text starts like JSON but does not parse.' };
    }
  }
  if (/^(npx|pnpm dlx|bunx|uvx)\s/.test(value)) {
    if (/[|;&`<>]|\$\(/.test(value)) return { type: 'unknown', reason: 'The command contains shell operators. Paste a single command.' };
    return { type: 'npx', command: value };
  }
  if (/^[./~]/.test(value) || /^[A-Za-z]:[\\/]/.test(value)) return { type: 'path', path: value };
  if (/\s/.test(value)) return { type: 'unknown', reason: HINT };
  const candidate = /^(https?:)?\/\//.test(value) ? value : /^(www\.)?github\.com\//.test(value) ? `https://${value}` : null;
  if (!candidate) return { type: 'unknown', reason: HINT };
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return { type: 'unknown', reason: 'The link is not a valid URL.' };
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopback(url.hostname))) {
    return { type: 'unknown', reason: 'Only HTTPS links are accepted.' };
  }
  if (url.hostname === 'github.com' || url.hostname === 'www.github.com') {
    return githubFromUrl(url) ?? { type: 'unknown', reason: 'Use a repository, a /tree/ folder or a /blob/ file link.' };
  }
  return rawFromUrl(url) ?? { type: 'unknown', reason: 'Link to a repository on GitHub or to a markdown file such as SKILL.md.' };
}
