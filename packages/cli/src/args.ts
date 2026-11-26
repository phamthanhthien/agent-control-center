export interface ParsedArgs {
  positional: string[];
  /** `--flag` is `true`; `--flag value` and `--flag=value` collect values. */
  flags: Record<string, true | string[]>;
}

/** Small flag parser for commands that take values (`--target cursor`). `valueFlags` names the flags that consume the next word. */
export function parseArgs(args: string[], valueFlags: string[] = []): ParsedArgs {
  const positional: string[] = [];
  const flags: Record<string, true | string[]> = {};
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? '';
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    const body = arg.slice(2);
    const eq = body.indexOf('=');
    const name = eq === -1 ? body : body.slice(0, eq);
    const inline = eq === -1 ? undefined : body.slice(eq + 1);
    if (inline !== undefined) flags[name] = [...(Array.isArray(flags[name]) ? (flags[name] as string[]) : []), inline];
    else if (valueFlags.includes(name) && i + 1 < args.length) {
      i += 1;
      flags[name] = [...(Array.isArray(flags[name]) ? (flags[name] as string[]) : []), args[i] ?? ''];
    } else flags[name] = true;
  }
  return { positional, flags };
}

export function flagValues(parsed: ParsedArgs, name: string): string[] {
  const value = parsed.flags[name];
  return Array.isArray(value) ? value.flatMap((item) => item.split(',')).filter(Boolean) : [];
}
