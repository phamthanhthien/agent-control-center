/** Quote a shell argument the same way the Install dialog builds `acc install …`. */
export function shellArg(value: string): string {
  return /^[A-Za-z0-9_./:@=,-]+$/.test(value) ? value : `'${value.replace(/'/g, "'\\''")}'`;
}

/** The `acc install` line that matches a confirm request (for the Copy button in the dialog). */
export function installCliCommand(
  input: string,
  request: {
    select: string[];
    scope: 'global' | string[];
    loadMode: 'always' | 'on-demand';
    renames: Record<string, string>;
    replace: string[];
  },
  totalItems: number
): string {
  return [
    'acc install',
    shellArg(input),
    ...(request.scope === 'global' ? [] : [`--workspace ${request.scope.join(',')}`]),
    ...(request.loadMode === 'on-demand' ? ['--on-demand'] : []),
    ...(request.select.length < totalItems ? [`--select ${request.select.join(',')}`] : []),
    ...Object.entries(request.renames).map(([key, name]) => `--rename ${key}=${name}`),
    ...request.replace.map((key) => `--replace ${key}`),
    '--yes',
  ].join(' ');
}
