import { it, expect } from 'vitest';
import { openDatabase, closeDatabase } from '../client.js';
import { sessionGraph } from './graph.js';
import { listSessions } from './sessions.js';
it('resolves a child to the entire tree without exposing request or permission content', async () => {
  const db = openDatabase(':memory:');
  try {
    const sql = db.$sqlite;
    expect(sessionGraph(db, 'missing')).toBeNull();
    sql.exec(`INSERT INTO agent_sessions(id,target_id,workspace_id,machine_id,started_at,last_event_at,status,source,kind,parent_session_id,worktree_path,git_branch,team_role,turns) VALUES
 ('root','kiro','w','m','1','1','running','acp','main',NULL,NULL,NULL,'chief',1),
 ('a','kiro','w','m','2','2','running','acp','child','root','secret','one','director',1),
 ('b','kiro','w','m','3','3','idle','acp','child','root','secret','two','director',1);
 INSERT INTO session_requests(id,kind,parent_session_id,payload_json,status,requested_at) VALUES ('q','start','b','{"prompt":"secret","agent":"kiro","teamRole":"worker","model":"fast"}','queued','4');
 INSERT INTO acp_permissions(id,session_id,tool_call_id,title,options_json,status,requested_at) VALUES ('p','a','tool','secret','[]','pending','5');
 INSERT INTO session_alerts(id,session_id,kind,severity,reason,evidence_json,opened_at,last_seen_at) VALUES ('alert','a','looping','critical','loop.guard-block','{}','5','5');`);
    const graph = sessionGraph(db, 'a')!;
    expect(graph.rootId).toBe('root');
    expect(graph.nodes).toMatchObject([
      { state: 'running' },
      { branch: 'one', state: 'waiting', alerts: [{ kind: 'looping' }] },
      { kind: 'gate', parentId: 'a' },
      { branch: 'two', state: 'done' },
      { kind: 'queued', state: 'next', role: 'worker', model: { requested: 'fast' } },
    ]);
    expect(JSON.stringify(graph)).not.toContain('secret');
    expect(await listSessions(db, { status: 'attention' })).toMatchObject([{ id: 'a' }]);
    expect(sessionGraph(db, 'root')).toEqual(graph);
    sql.exec("UPDATE acp_permissions SET status='allowed'");
    expect(sessionGraph(db, 'root')?.stamp).not.toBe(graph.stamp);
  } finally {
    closeDatabase(db);
  }
});
