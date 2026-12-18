import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase } from '../client.js';
import { AcpRecorder } from './acp.js';
import { getSessionTeam, getWorkspaceTeamMode, setSessionTeam, setWorkspaceTeamMode } from './team-mode.js';

const homes: string[] = [];

afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

describe('team mode columns', () => {
  it('defaults team_mode to off and upgrades the columns', () => {
    const home = mkdtempSync(path.join(tmpdir(), 'acc-team-mode-'));
    homes.push(home);
    const db = openDatabase(path.join(home, 'acc.db'));
    try {
      db.$sqlite
        .prepare(
          "INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES ('app', '/tmp/app', NULL, 'local', 'hybrid', '2026-12-01T00:00:00Z')"
        )
        .run();
      expect(getWorkspaceTeamMode(db, 'app')).toBe('off');
      setWorkspaceTeamMode(db, 'app', 'on');
      expect(getWorkspaceTeamMode(db, 'app')).toBe('on');
      expect(getWorkspaceTeamMode(db, 'missing')).toBe('off');

      const session = AcpRecorder.start(db, home, {
        workspaceId: 'app',
        machineId: 'm1',
        target: 'kiro',
        nativeId: 'n1',
        cwd: home,
        teamRole: 'specialist',
        teamPosition: 'specialist',
        now: Date.parse('2026-12-01T05:00:00Z'),
      });
      expect(getSessionTeam(db, session.id)).toEqual({ teamRole: 'specialist', teamPosition: 'specialist' });
      setSessionTeam(db, session.id, 'director', 'director');
      expect(getSessionTeam(db, session.id)).toEqual({ teamRole: 'director', teamPosition: 'director' });
    } finally {
      closeDatabase(db);
    }
  });
});
