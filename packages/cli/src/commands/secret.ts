import { checkSecretName, secretStore, type SecretStore } from '@acc/core';
import { accHome } from './engine.js';

export const SECRET_USAGE = 'Usage: acc secret set <name> | list | rm <name>   (the value is read from stdin or a hidden prompt, never from the command line)';

export interface SecretCommandOptions {
  store?: SecretStore;
  /** Gives the value of `acc secret set`. Default: stdin when it is piped, else a hidden prompt. */
  readValue?: (prompt: string) => Promise<string>;
}

/** Reads all of a piped stdin, or asks on the terminal without echoing the keys. */
export async function readSecretInput(prompt: string, stdin: NodeJS.ReadStream = process.stdin, ask: NodeJS.WriteStream = process.stderr): Promise<string> {
  if (!stdin.isTTY) {
    const chunks: Buffer[] = [];
    for await (const chunk of stdin) chunks.push(Buffer.from(chunk as Buffer));
    return Buffer.concat(chunks)
      .toString('utf8')
      .replace(/\r?\n$/, '');
  }
  ask.write(prompt);
  return new Promise<string>((resolve, reject) => {
    let value = '';
    const done = (finish: () => void): void => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.off('data', onData);
      ask.write('\n');
      finish();
    };
    const onData = (chunk: Buffer): void => {
      for (const char of chunk.toString('utf8')) {
        if (char === '\r' || char === '\n') return done(() => resolve(value));
        if (char === '\u0003') return done(() => reject(new Error('Cancelled.')));
        if (char === '\u007f' || char === '\b') value = value.slice(0, -1);
        else value += char;
      }
    };
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on('data', onData);
  });
}

/** `acc secret set|list|rm`. Prints names and the backend, never a value. */
export async function secretCommand(args: string[], options: SecretCommandOptions = {}): Promise<string> {
  const [action, name, ...extra] = args;
  const store = options.store ?? secretStore({ home: accHome() });
  if (action === 'list' && !name) {
    const names = await store.list();
    return names.length > 0 ? `${names.join('\n')}\n` : `No secrets stored (backend: ${store.id}).\n`;
  }
  if ((action !== 'set' && action !== 'rm') || !name) throw new Error(SECRET_USAGE);
  if (extra.length > 0) {
    throw new Error(
      action === 'set' ? 'Pass the value on stdin or at the prompt. A value on the command line shows in the process list and the shell history.' : SECRET_USAGE
    );
  }
  checkSecretName(name);
  if (action === 'rm') {
    if ((await store.get(name)) === null) return `No secret called ${name}.\n`;
    await store.remove(name);
    return `Removed ${name} (backend: ${store.id}).\n`;
  }
  const value = await (options.readValue ?? readSecretInput)(`Value for ${name} (hidden): `);
  await store.set(name, value);
  return `Stored ${name} (backend: ${store.id}). Refer to it as \${secret:${name}} in a server's env or headers.\n`;
}
