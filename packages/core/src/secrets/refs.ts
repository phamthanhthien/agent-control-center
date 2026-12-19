/*
 * Secret references of docs/design/tool-gateway.md §9.3. A server config holds `${secret:<name>}` where the value
 * would be; only the process that starts the server (the gateway pool) swaps the reference for the stored value.
 */

/** A secret name is kebab-case, like every other ACC id (`github-token`, `oauth-figma`). */
export const SECRET_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const SECRET_NAME_MAX = 64;
/** Values shorter than this are not replaced in a tool result: too short to tell from ordinary text (§9.4). */
export const SECRET_REDACT_MIN = 8;

const REF = /\$\{secret:([a-z0-9]+(?:-[a-z0-9]+)*)\}/g;

export function validSecretName(name: string): boolean {
  return name.length <= SECRET_NAME_MAX && SECRET_NAME.test(name);
}

export function secretRef(name: string): string {
  return `\${secret:${name}}`;
}

/** Names referenced by one string, in order of appearance, without repeats. */
export function secretRefNames(text: string): string[] {
  return [...new Set([...text.matchAll(REF)].map((match) => match[1] ?? ''))];
}

/** Names referenced by the values of a map (an `env` or `headers` block). */
export function secretRefNamesOf(map: Record<string, string> | undefined): string[] {
  return [...new Set(Object.values(map ?? {}).flatMap(secretRefNames))];
}

export interface ResolvedMap {
  values: Record<string, string>;
  /** Names that were referenced and had no stored value. */
  missing: string[];
}

/**
 * Replace every reference in the values of `map`. `lookup` is a plain function so the caller picks async or sync.
 * A reference whose secret is missing stays as written and is listed in `missing`.
 */
export function substituteSecretRefs(map: Record<string, string>, lookup: (name: string) => string | null): ResolvedMap {
  const missing = new Set<string>();
  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries(map))
    values[key] = value.replace(REF, (whole, name: string) => {
      const found = lookup(name);
      if (found === null) {
        missing.add(name);
        return whole;
      }
      return found;
    });
  return { values, missing: [...missing] };
}

export interface ResolvedSecret {
  name: string;
  value: string;
}

/** Replace each secret value found in `text` by `[secret:<name>]`. Longer values go first, so one that contains another is whole. */
export function redactSecretText(text: string, secrets: readonly ResolvedSecret[]): string {
  let out = text;
  for (const secret of [...secrets].sort((a, b) => b.value.length - a.value.length))
    if (secret.value.length >= SECRET_REDACT_MIN && out.includes(secret.value)) out = out.split(secret.value).join(`[secret:${secret.name}]`);
  return out;
}

/** Deep copy of a tool result with `redactSecretText` applied to every string. Keys are left alone. */
export function redactSecretValues<T>(value: T, secrets: readonly ResolvedSecret[]): T {
  if (secrets.length === 0) return value;
  const walk = (item: unknown, depth: number): unknown => {
    if (typeof item === 'string') return redactSecretText(item, secrets);
    if (item === null || typeof item !== 'object' || depth > 32) return item;
    if (Array.isArray(item)) return item.map((entry) => walk(entry, depth + 1));
    return Object.fromEntries(Object.entries(item as Record<string, unknown>).map(([key, entry]) => [key, walk(entry, depth + 1)]));
  };
  return walk(value, 0) as T;
}

/** A key that names a credential: `GITHUB_TOKEN`, `api-key`, `Authorization`, `DB_PASSWORD`. */
const CREDENTIAL_KEY = /(?:pass(?:word|wd|phrase)?|pwd|secret|token|api[_-]?key|apikey|access[_-]?key|private[_-]?key|auth(?:orization)?|credential|cookie)/i;

export function looksLikeCredentialKey(key: string): boolean {
  return CREDENTIAL_KEY.test(key);
}

/** `GITHUB_PERSONAL_ACCESS_TOKEN` of server `github` becomes `github-github-personal-access-token`, as a valid secret name. */
export function secretNameFor(server: string, key: string): string {
  const slug = (text: string): string =>
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  const joined = [slug(server), slug(key)].filter(Boolean).join('-') || 'secret';
  return joined.slice(0, SECRET_NAME_MAX).replace(/-+$/, '');
}
