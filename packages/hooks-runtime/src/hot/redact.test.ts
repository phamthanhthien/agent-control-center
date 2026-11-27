import { describe, expect, it } from 'vitest';
import { commandTouchesSensitive, inputPaths, isSensitivePath, redactJson, redactText, redactValue } from './redact.js';
import { firstShell, splitCommandChain } from './util.js';

const FAKE_GH = `ghp_${'x'.repeat(36)}`;

describe('redactText: one test per secret pattern', () => {
  const cases: [string, string, string][] = [
    ['GitHub classic token', `token ${FAKE_GH} here`, 'github-token'],
    ['GitHub fine-grained token', `github_pat_${'A1'.repeat(15)}`, 'github-token'],
    ['GitHub OAuth/app tokens', `gho_${'a'.repeat(36)} ghs_${'b'.repeat(36)}`, 'github-token'],
    ['npm token', `//registry.npmjs.org/:_authToken npm_${'Z9'.repeat(18)}`, 'npm-token'],
    ['AWS access key id', 'aws key AKIAIOSFODNN7EXAMPLE end', 'aws-key'],
    ['AWS temporary key id', 'ASIAJEXAMPLEXEG2JICE', 'aws-key'],
    ['GCP API key', `key=AIza${'S'.repeat(35)}`, 'gcp-key'],
    ['GCP OAuth access token', `ya29.${'a0Af'.repeat(10)}`, 'gcp-oauth'],
    ['Slack token', 'xoxb-1234567890-abcdefghij', 'slack-token'],
    ['Stripe key', `sk_live_${'4eC39HqLyjWDarjtT1zdp7dc'}`, 'stripe-key'],
    ['OpenAI / Anthropic style key', `sk-ant-${'api03-'.repeat(5)}`, 'api-key'],
    ['JWT', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U', 'jwt'],
    ['Bearer token', 'Authorization: Bearer abcdefghijklmnop.qrstu', 'header'],
    ['Bearer token without header', 'curl -H "x: Bearer abcdefghijklmnopqrst"', 'bearer'],
    ['Basic auth', 'use Basic dXNlcjpwYXNzd29yZDEyMw== now', 'bearer'],
    ['private key block', '-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA\n-----END OPENSSH PRIVATE KEY-----', 'private-key'],
    ['RSA private key block', '-----BEGIN RSA PRIVATE KEY-----\nMIIEow\n-----END RSA PRIVATE KEY-----', 'private-key'],
    ['postgres connection string', 'postgres://app:s3cr3t-pw@db.internal:5432/app', 'connection-string'],
    ['mongodb+srv connection string', 'mongodb+srv://root:hunter2@cluster0.example.net/test', 'connection-string'],
    ['redis connection string', 'redis://default:p4ss@cache:6379', 'connection-string'],
    ['password= assignment', 'password=hunter2', 'assignment'],
    ['secret= assignment with quotes', 'CLIENT_SECRET="abc def"', 'assignment'],
    ['token= in a URL query', 'https://x.test/cb?token=abc123&x=1', 'assignment'],
    ['export API_KEY=', 'export API_KEY=abcdef12345', 'assignment'],
    ['JSON "password": value', '{"password": "hunter2"}', 'assignment'],
    ['YAML token: value', 'token: Zx9_aa88bb77cc', 'assignment'],
    ['x-hasura-admin-secret header', 'x-hasura-admin-secret: myadminsecretkey', 'header'],
    ['Cookie header', 'Cookie: session=abc123456789', 'header'],
  ];
  for (const [name, input, kind] of cases) {
    it(name, () => {
      const out = redactText(input);
      expect(out).toContain(`[REDACTED:${kind}]`);
      for (const secret of ['hunter2', 's3cr3t-pw', 'p4ss', FAKE_GH, 'AKIAIOSFODNN7EXAMPLE', 'abcdef12345', 'myadminsecretkey', 'dXNlcjpwYXNzd29yZDEyMw'])
        if (input.includes(secret)) expect(out).not.toContain(secret);
    });
  }

  it('keeps ordinary code readable', () => {
    const code = 'function login(password: string, token?: Token) {\n  const passwordField = form.password;\n  return api.token;\n}';
    expect(redactText(code)).toBe(code);
    expect(redactText('the secret is safe')).toBe('the secret is safe');
    expect(redactText('password=')).toBe('password=');
    expect(redactText('API_KEY=${API_KEY}')).toBe('API_KEY=${API_KEY}');
    expect(redactText('if (password === input) return token == other;')).toBe('if (password === input) return token == other;');
    expect(redactText('const password = "hunter2";')).toContain('[REDACTED:assignment]');
  });

  it('keeps the user and host of a connection string', () => {
    expect(redactText('postgres://app:pw123@db:5432/x')).toBe('postgres://app:[REDACTED:connection-string]@db:5432/x');
  });

  it('is idempotent', () => {
    const once = redactText(`password=abc ${FAKE_GH}`);
    expect(redactText(once)).toBe(once);
  });

  it('redacts values under secret-looking keys in objects and caps long text', () => {
    const value = redactValue({ apiKey: 'plain', nested: { Authorization: 'Basic x', list: [`a ${FAKE_GH}`] }, long: 'a'.repeat(60_000) }) as Record<
      string,
      unknown
    >;
    expect(value.apiKey).toBe('[REDACTED:key]');
    expect(JSON.stringify(value)).not.toContain(FAKE_GH);
    expect(String(value.long)).toContain('[truncated');
    expect(redactJson({ token: 'abc' })).toContain('[REDACTED:key]');
  });
});

describe('sensitive files', () => {
  it('recognises .env files and credential folders', () => {
    for (const file of [
      '.env',
      '.env.local',
      'apps/web/.env.production',
      '/Users/t/.ssh/id_ed25519',
      '~/.aws/credentials',
      'C:\\Users\\t\\.ssh\\config',
      '.npmrc',
      'id_rsa.pub',
    ])
      expect(isSensitivePath(file)).toBe(true);
    for (const file of ['src/env.ts', 'environment.md', '.envrc.example.md', 'docs/aws.md', 'ssh.ts']) expect(isSensitivePath(file)).toBe(false);
  });

  it('spots commands that touch them', () => {
    expect(commandTouchesSensitive('cat .env')).toBe(true);
    expect(commandTouchesSensitive('grep KEY apps/web/.env.local')).toBe(true);
    expect(commandTouchesSensitive('cat ~/.aws/credentials')).toBe(true);
    expect(commandTouchesSensitive('ls ~/.ssh')).toBe(true);
    expect(commandTouchesSensitive('pnpm test src/env.test.ts')).toBe(false);
  });

  it('finds paths in nested tool inputs', () => {
    expect(inputPaths({ operations: [{ mode: 'Line', path: 'a.txt' }, { path: '.env' }], file_path: 'b.ts' }).sort()).toEqual(['.env', 'a.txt', 'b.ts']);
  });
});

describe('shell chains', () => {
  it('splits on && || ; | and newlines, not inside quotes', () => {
    expect(splitCommandChain('cd /tmp && pnpm test || echo "a && b" ; git status | head -2')).toEqual([
      'cd /tmp',
      'pnpm test',
      'echo "a && b"',
      'git status',
      'head -2',
    ]);
    expect(splitCommandChain('npm run build 2>&1 | tail')).toEqual(['npm run build 2>&1', 'tail']);
  });

  it('records only the first command of a chain', () => {
    expect(firstShell('cd /tmp && pnpm test && git commit -m "x && y"', 'program+sub')).toEqual({ program: 'pnpm', sub: 'test' });
    expect(firstShell('git status | head -2; ls', 'program+sub')).toEqual({ program: 'git', sub: 'status' });
    expect(firstShell('(cd a; make)', 'program')).toEqual({ program: 'make' });
    expect(firstShell('cd a && echo done', 'program')).toEqual({ program: 'cd' });
    expect(firstShell('export A=1 && cd x && git status', 'program+sub')).toEqual({ program: 'git', sub: 'status' });
    expect(firstShell('x', 'off')).toBeUndefined();
    expect(firstShell('   ', 'program')).toBeUndefined();
  });
});
