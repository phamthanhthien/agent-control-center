/**
 * Hook payload fixtures. Field names come from the official docs read on 2026-11-25:
 * Cursor https://cursor.com/docs/agent/hooks, Kiro https://kiro.dev/docs/hooks/,
 * Claude Code https://code.claude.com/docs/en/hooks, Codex https://developers.openai.com/codex/hooks.
 * Kiro IDE payloads are NOT verified: fields marked as guesses must be replaced by probe output.
 */
export const SENTINEL = 'ACC_SECRET_SENTINEL';

const cursorCommon = {
  conversation_id: 'conv-1',
  generation_id: 'gen-1',
  model: 'claude-sonnet',
  model_params: { secret: SENTINEL },
  cursor_version: '2.1.0',
  workspace_roots: ['/Users/thien/code/app'],
  user_email: `${SENTINEL}@example.com`,
  transcript_path: `/tmp/${SENTINEL}.jsonl`,
};

export const cursorFixtures: Record<string, Record<string, unknown>> = {
  sessionStart: { ...cursorCommon, hook_event_name: 'sessionStart', session_id: 'conv-1', is_background_agent: false, composer_mode: 'agent' },
  sessionEnd: {
    ...cursorCommon,
    hook_event_name: 'sessionEnd',
    session_id: 'conv-1',
    reason: 'completed',
    duration_ms: 1234,
    final_status: 'completed',
    error_message: SENTINEL,
  },
  postToolUse: {
    ...cursorCommon,
    hook_event_name: 'postToolUse',
    tool_name: 'Shell',
    tool_input: { command: `curl -H "Authorization: Bearer ${SENTINEL}" https://example.com` },
    tool_output: SENTINEL,
    tool_use_id: 'tu-1',
    cwd: '/Users/thien/code/app',
    duration: 42,
  },
  postToolUseMcp: {
    ...cursorCommon,
    hook_event_name: 'postToolUse',
    tool_name: 'MCP:get_rules',
    tool_input: { paths: SENTINEL },
    tool_output: SENTINEL,
    tool_use_id: 'tu-2',
  },
  postToolUseFailure: {
    ...cursorCommon,
    hook_event_name: 'postToolUseFailure',
    tool_name: 'Read',
    tool_use_id: 'tu-3',
    error_message: SENTINEL,
    failure_type: 'timeout',
    duration: 10,
    is_interrupt: false,
  },
  afterMCPExecution: {
    ...cursorCommon,
    hook_event_name: 'afterMCPExecution',
    tool_name: 'get_rules',
    tool_input: JSON.stringify({ paths: [SENTINEL], workspace: SENTINEL }),
    mcp_server_name: 'acc',
    result_json: JSON.stringify({ secret: SENTINEL }),
    duration: 12,
  },
  afterFileEdit: {
    ...cursorCommon,
    hook_event_name: 'afterFileEdit',
    file_path: '/Users/thien/code/app/src/a.ts',
    edits: [{ old_string: `one\ntwo ${SENTINEL}\n`, new_string: `one\nthree\nfour ${SENTINEL}\n` }],
  },
  subagentStop: {
    ...cursorCommon,
    hook_event_name: 'subagentStop',
    subagent_type: 'explore',
    status: 'completed',
    duration_ms: 500,
    message_count: 3,
    tool_call_count: 4,
    modified_files: ['a.ts'],
    task: SENTINEL,
    summary: SENTINEL,
  },
  preCompact: {
    ...cursorCommon,
    hook_event_name: 'preCompact',
    trigger: 'auto',
    context_usage_percent: 91,
    context_tokens: 182000,
    context_window_size: 200000,
    message_count: 40,
  },
  stop: { ...cursorCommon, hook_event_name: 'stop', status: 'completed', loop_count: 0 },
};

const claudeCommon = {
  session_id: 'sess-1',
  prompt_id: 'prompt-1',
  transcript_path: `/tmp/${SENTINEL}.jsonl`,
  cwd: '/Users/thien/code/app',
  permission_mode: 'default',
};

export const claudeFixtures: Record<string, Record<string, unknown>> = {
  SessionStart: { ...claudeCommon, hook_event_name: 'SessionStart', source: 'startup', model: 'claude-opus', session_title: SENTINEL },
  SessionEnd: { ...claudeCommon, hook_event_name: 'SessionEnd', reason: 'other' },
  PostToolUseBash: {
    ...claudeCommon,
    hook_event_name: 'PostToolUse',
    tool_name: 'Bash',
    tool_input: { command: `git commit -m "${SENTINEL}"` },
    tool_response: { stdout: SENTINEL },
    tool_use_id: 'tu-1',
    duration_ms: 20,
  },
  PostToolUseWrite: {
    ...claudeCommon,
    hook_event_name: 'PostToolUse',
    tool_name: 'Write',
    tool_input: { file_path: '/Users/thien/code/app/src/new.ts', content: `a\nb ${SENTINEL}\nc\n` },
    tool_response: { type: 'create', content: SENTINEL },
    tool_use_id: 'tu-2',
  },
  PostToolUseEdit: {
    ...claudeCommon,
    hook_event_name: 'PostToolUse',
    tool_name: 'Edit',
    tool_input: { file_path: 'C:\\code\\app\\src\\b.ts', old_string: `x ${SENTINEL}`, new_string: `y\nz ${SENTINEL}` },
    tool_response: SENTINEL,
    tool_use_id: 'tu-3',
  },
  PostToolUseMcp: {
    ...claudeCommon,
    hook_event_name: 'PostToolUse',
    tool_name: 'mcp__acc__get_rules',
    tool_input: { paths: [SENTINEL] },
    tool_response: { rules: SENTINEL },
    tool_use_id: 'tu-4',
    mcp_server: { name: 'acc', source: 'project' },
  },
  PostToolUseFailure: {
    ...claudeCommon,
    hook_event_name: 'PostToolUseFailure',
    tool_name: 'Bash',
    tool_input: { command: 'pnpm test' },
    error: SENTINEL,
    is_interrupt: true,
    duration_ms: 5,
    tool_use_id: 'tu-5',
  },
  Stop: { ...claudeCommon, hook_event_name: 'Stop', last_assistant_message: SENTINEL },
  StopFailure: { ...claudeCommon, hook_event_name: 'StopFailure', error: SENTINEL },
  SubagentStop: { ...claudeCommon, hook_event_name: 'SubagentStop', agent_id: 'a1', agent_type: 'Explore', last_assistant_message: SENTINEL },
  PreCompact: { ...claudeCommon, hook_event_name: 'PreCompact', trigger: 'auto' },
  InstructionsLoaded: {
    ...claudeCommon,
    hook_event_name: 'InstructionsLoaded',
    file_path: '/Users/thien/code/app/.claude/rules/acc/line-endings.md',
    memory_type: 'Project',
    load_reason: 'session_start',
  },
  PostModelSwitch: { ...claudeCommon, hook_event_name: 'PostModelSwitch', from_model: 'a', to_model: 'claude-sonnet' },
};

const codexCommon = {
  session_id: 'cx-1',
  turn_id: 'turn-1',
  transcript_path: `/tmp/${SENTINEL}`,
  cwd: '/Users/thien/code/app',
  model: 'gpt-5',
  permission_mode: 'default',
};

export const codexFixtures: Record<string, Record<string, unknown>> = {
  SessionStart: { ...codexCommon, hook_event_name: 'SessionStart' },
  PostToolUseBash: {
    ...codexCommon,
    hook_event_name: 'PostToolUse',
    tool_name: 'Bash',
    tool_use_id: 'c1',
    tool_input: { command: `pnpm test --token ${SENTINEL}` },
    tool_response: SENTINEL,
  },
  PostToolUsePatch: {
    ...codexCommon,
    hook_event_name: 'PostToolUse',
    tool_name: 'apply_patch',
    tool_use_id: 'c2',
    tool_input: {
      command: `*** Begin Patch\n*** Update File: src/a.ts\n@@\n-old ${SENTINEL}\n+new\n+newer\n*** Add File: src/b.ts\n+hello\n*** Delete File: src/c.ts\n*** End Patch\n`,
    },
    tool_response: SENTINEL,
  },
  PostToolUseMcp: {
    ...codexCommon,
    hook_event_name: 'PostToolUse',
    tool_name: 'mcp__acc__get_rules',
    tool_use_id: 'c3',
    tool_input: { paths: [SENTINEL] },
    tool_response: SENTINEL,
  },
  Stop: { ...codexCommon, hook_event_name: 'Stop', last_assistant_message: SENTINEL },
};

export const kiroFixtures: Record<string, Record<string, unknown>> = {
  SessionStart: { hook_event_name: 'SessionStart', cwd: '/Users/thien/code/app', session_id: 'k-1' },
  Stop: { hook_event_name: 'Stop', cwd: '/Users/thien/code/app', session_id: 'k-1', last_assistant_message: SENTINEL },
  PostToolUseShell: {
    hook_event_name: 'PostToolUse',
    cwd: '/Users/thien/code/app',
    session_id: 'k-1',
    tool_name: 'execute_bash',
    tool_input: { command: `npm run build ${SENTINEL}` },
    tool_response: SENTINEL,
  },
  PostToolUseMcp: {
    hook_event_name: 'PostToolUse',
    cwd: '/Users/thien/code/app',
    session_id: 'k-1',
    tool_name: 'mcp_acc_get_rules',
    tool_input: { paths: [SENTINEL] },
    tool_response: SENTINEL,
  },
  // Field name of the saved path is a guess until the probe runs on a Kiro IDE machine.
  PostFileSave: { hook_event_name: 'PostFileSave', cwd: '/Users/thien/code/app', file_path: '/Users/thien/code/app/src/s.ts', prompt: SENTINEL },
  PostTaskExec: { hook_event_name: 'PostTaskExec', cwd: '/Users/thien/code/app', session_id: 'k-1', task: SENTINEL },
  SubagentStop: {
    hook_event_name: 'SubagentStop',
    cwd: '/Users/thien/code/app',
    session_id: 'k-1',
    agent_id: 'x',
    agent_name: 'reviewer',
    last_assistant_message: SENTINEL,
  },
};

/**
 * kiro-cli 2.27.1, captured 26/11/2026 with a logging hook on a scratch agent (values replaced; the session id and
 * paths are made up). Event names are camelCase; `tool_name` is `shell`, not `execute_bash`.
 */
export const kiroCliFixtures: Record<string, Record<string, unknown>> = {
  agentSpawn: { hook_event_name: 'agentSpawn', cwd: '/Users/thien/code/app', session_id: '11111111-2222-3333-4444-555555555555' },
  stop: {
    hook_event_name: 'stop',
    cwd: '/Users/thien/code/app',
    session_id: '11111111-2222-3333-4444-555555555555',
    assistant_response: SENTINEL,
  },
  postToolUseShell: {
    hook_event_name: 'postToolUse',
    cwd: '/Users/thien/code/app',
    session_id: '11111111-2222-3333-4444-555555555555',
    tool_name: 'shell',
    tool_input: { command: `echo ${SENTINEL}` },
    tool_response: { items: [SENTINEL] },
  },
  postToolUseMcp: {
    hook_event_name: 'postToolUse',
    cwd: '/Users/thien/code/app',
    session_id: '11111111-2222-3333-4444-555555555555',
    tool_name: '@acc/get_rules',
    tool_input: { paths: [SENTINEL] },
    tool_response: { items: [SENTINEL] },
  },
};

/** A fake GitHub token: `ghp_` plus 36 characters. Planted in content fixtures to prove it never reaches disk. */
export const FAKE_GH_TOKEN = `ghp_${'x'.repeat(36)}`;

/**
 * kiro-cli 2.27.1 payloads with content, captured on 26/11/2026 with a logging hook in a scratch folder (values shortened,
 * secrets planted). Tool names are `read`, `write`, `shell`; `write` carries `command: create|strReplace`.
 */
const KIRO_SESSION = '2bcbc5d0-cd13-4b48-88a8-ef66f3ccb267';
export const kiroCliContentFixtures: Record<string, Record<string, unknown>> = {
  userPromptSubmit: {
    hook_event_name: 'userPromptSubmit',
    cwd: '/Users/thien/code/app',
    session_id: KIRO_SESSION,
    prompt: `Read a.txt and use the token ${FAKE_GH_TOKEN} to call the API`,
  },
  postToolUseRead: {
    hook_event_name: 'postToolUse',
    cwd: '/Users/thien/code/app',
    session_id: KIRO_SESSION,
    tool_name: 'read',
    tool_input: { operations: [{ mode: 'Line', path: 'a.txt' }] },
    tool_response: { items: [{ Text: 'hello' }] },
  },
  postToolUseReadEnv: {
    hook_event_name: 'postToolUse',
    cwd: '/Users/thien/code/app',
    session_id: KIRO_SESSION,
    tool_name: 'read',
    tool_input: { operations: [{ mode: 'Line', path: '.env.local' }] },
    tool_response: { items: [{ Text: `DATABASE_URL=postgres://app:${SENTINEL}@db/app` }] },
  },
  postToolUseStrReplace: {
    hook_event_name: 'postToolUse',
    cwd: '/Users/thien/code/app',
    session_id: KIRO_SESSION,
    tool_name: 'write',
    tool_input: { command: 'strReplace', path: 'a.txt', oldStr: 'hello', newStr: 'hi' },
    tool_response: { items: [{ Text: 'Successfully replaced 1 occurrence(s) in /Users/thien/code/app/a.txt.' }] },
  },
  postToolUseCreate: {
    hook_event_name: 'postToolUse',
    cwd: '/Users/thien/code/app',
    session_id: KIRO_SESSION,
    tool_name: 'write',
    tool_input: { command: 'create', path: 'b.txt', content: `First line.\nSecond line.\napi_key = "${SENTINEL}"\n` },
    tool_response: { items: [{ Text: 'Successfully created /Users/thien/code/app/b.txt (3 lines).' }] },
  },
  postToolUseShell: {
    hook_event_name: 'postToolUse',
    cwd: '/Users/thien/code/app',
    session_id: KIRO_SESSION,
    tool_name: 'shell',
    tool_input: { command: `cd /tmp && GITHUB_TOKEN=${FAKE_GH_TOKEN} pnpm test && git commit -m x` },
    tool_response: { items: [{ Json: { exit_status: 'exit status: 0', stdout: `done\nAuthorization: Bearer ${SENTINEL}abcdefgh\n`, stderr: '' } }] },
  },
  postToolUseMcp: {
    hook_event_name: 'postToolUse',
    cwd: '/Users/thien/code/app',
    session_id: KIRO_SESSION,
    tool_name: '@acc/get_rules',
    tool_input: { paths: ['src/a.ts'] },
    tool_response: { items: [{ Text: '# Rules\n- line endings' }] },
  },
  stop: {
    hook_event_name: 'stop',
    cwd: '/Users/thien/code/app',
    session_id: KIRO_SESSION,
    assistant_response: `Done. I used password=${SENTINEL} and **bold** text.`,
  },
};

/**
 * Hermes Agent shell-hook payloads. Shape from https://hermes-agent.nousresearch.com/docs/user-guide/features/hooks (JSON wire
 * protocol) and `agent/shell_hooks.py::_payload_fields` of hermes-agent: `{hook_event_name, tool_name, tool_input, session_id,
 * cwd, profile, extra}`. What goes in `extra` follows the plugin-hook catalog of the same page. Written from the docs, NOT
 * captured from a running Hermes: replace with probe output once one is installed. Sentinels sit in fields ACC must never keep.
 */
const hermesCommon = { profile: 'default', cwd: '/Users/thien/code/app', session_id: 'sess_abc123' };

export const hermesFixtures: Record<string, Record<string, unknown>> = {
  on_session_start: {
    ...hermesCommon,
    hook_event_name: 'on_session_start',
    tool_name: null,
    tool_input: null,
    extra: { model: 'anthropic/claude-sonnet-4.6', platform: 'cli', kanban_task_id: '' },
  },
  pre_llm_call: {
    ...hermesCommon,
    hook_event_name: 'pre_llm_call',
    tool_name: null,
    tool_input: null,
    extra: {
      user_message: `Fix the bug, key ${SENTINEL}`,
      conversation_history: [{ role: 'user', content: SENTINEL }],
      is_first_turn: true,
      model: 'anthropic/claude-sonnet-4.6',
      platform: 'cli',
      turn_id: 'turn-1',
    },
  },
  post_llm_call: {
    ...hermesCommon,
    hook_event_name: 'post_llm_call',
    tool_name: null,
    tool_input: null,
    extra: {
      user_message: 'Fix the bug',
      assistant_response: 'Done: fixed it.',
      conversation_history: [{ role: 'assistant', content: SENTINEL }],
      model: 'anthropic/claude-sonnet-4.6',
      platform: 'cli',
      turn_id: 'turn-1',
    },
  },
  post_tool_call_terminal: {
    ...hermesCommon,
    hook_event_name: 'post_tool_call',
    tool_name: 'terminal',
    tool_input: { command: `cd /tmp && GITHUB_TOKEN=${FAKE_GH_TOKEN} pnpm test` },
    extra: {
      result: JSON.stringify({ output: `token ${FAKE_GH_TOKEN}`, exit_code: 0 }),
      duration_ms: 1500,
      task_id: 't1',
      tool_call_id: 'call_1',
      turn_id: 'turn-1',
    },
  },
  post_tool_call_terminal_failed: {
    ...hermesCommon,
    hook_event_name: 'post_tool_call',
    tool_name: 'terminal',
    tool_input: { command: 'git commit -m x' },
    extra: { result: JSON.stringify({ output: 'nothing to commit', exit_code: 1 }), duration_ms: 20, tool_call_id: 'call_2' },
  },
  post_tool_call_write_file: {
    ...hermesCommon,
    hook_event_name: 'post_tool_call',
    tool_name: 'write_file',
    tool_input: { path: '/Users/thien/code/app/src/new.ts', content: `a\nb ${SENTINEL}\nc\n` },
    extra: { result: JSON.stringify({ ok: true }), duration_ms: 4, tool_call_id: 'call_3' },
  },
  post_tool_call_patch: {
    ...hermesCommon,
    hook_event_name: 'post_tool_call',
    tool_name: 'patch',
    tool_input: { path: 'src/a.ts', old_string: 'one\n', new_string: 'two\nthree\n' },
    extra: { result: JSON.stringify({ ok: true }), duration_ms: 6, tool_call_id: 'call_4' },
  },
  post_tool_call_mcp: {
    ...hermesCommon,
    hook_event_name: 'post_tool_call',
    tool_name: 'mcp_agent-control-center_get_rules',
    tool_input: { paths: [SENTINEL], workspace: SENTINEL },
    extra: { result: SENTINEL, duration_ms: 12, tool_call_id: 'call_5' },
  },
  post_tool_call_error: {
    ...hermesCommon,
    hook_event_name: 'post_tool_call',
    tool_name: 'read_file',
    tool_input: { path: 'missing.txt' },
    extra: { result: '{"error":"not found"}', status: 'error', error_type: 'FileNotFoundError', error_message: SENTINEL, duration_ms: 2 },
  },
  subagent_stop: {
    ...hermesCommon,
    hook_event_name: 'subagent_stop',
    tool_name: null,
    tool_input: null,
    extra: { child_role: 'leaf', child_summary: SENTINEL, child_status: 'completed', tool_call_history: [{ tool_name: 'read_file' }], duration_ms: 900 },
  },
  post_compaction: {
    ...hermesCommon,
    hook_event_name: 'post_compaction',
    tool_name: null,
    tool_input: null,
    extra: { old_session_id: 'sess_old', kind: 'summarize', reason: 'pre_api', before_tokens: 90000, after_tokens: 20000, messages_removed: 40 },
  },
  on_session_finalize: {
    ...hermesCommon,
    hook_event_name: 'on_session_finalize',
    tool_name: null,
    tool_input: null,
    extra: { platform: 'cli' },
  },
};
