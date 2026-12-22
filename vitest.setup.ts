import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// Every test file starts with its own ACC_HOME. Without it, resolveAccRoot reads accPath from the real
// ~/.acc/machine.yaml, and a test that writes to the resolved root (acc release, acc rule new) edits the real checkout.
process.env.ACC_HOME = mkdtempSync(path.join(tmpdir(), 'acc-test-home-'));
delete process.env.ACC_ROOT;
delete process.env.ACC_REGISTRY;

// The tool layer would install tools from the network on a first sync. Tests that exercise it pass `skipTools: false` and a fake runner.
process.env.ACC_SKIP_TOOLS = '1';

// Secrets of the tests go to files in the temp ACC_HOME, never to the Keychain, the Secret Service or DPAPI of the person running them.
process.env.ACC_SECRET_BACKEND = 'file';
