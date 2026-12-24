import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LOOP_TOOLS, loopRequests } from '../src/tools';
import { TOOL_REGISTRY, discoverTools, validateToolRequest } from '../src/tool-registry';
import { defaultPolicy } from '../electron/policy';

test('canonical registry covers every reachable protocol tool with schemas and effects', () => {
  assert.deepEqual(Object.keys(TOOL_REGISTRY).sort(), [...LOOP_TOOLS].sort());
  for (const [name, entry] of Object.entries(TOOL_REGISTRY)) {
    assert.equal(entry.inputSchema.properties.tool.const, name);
    assert.deepEqual(entry.inputSchema.required, ['tool', 'input']);
    assert.ok(entry.effects.length);
  }
  assert.ok(TOOL_REGISTRY.tool_search.effects.includes('conditional-external-discovery'));
  const result = discoverTools({ tool: 'tool_describe', input: 'tasks' }, defaultPolicy(), 'ask', true);
  assert.equal(result.tools[0].name, 'tasks');
  assert.ok(result.tools[0].inputSchema?.properties?.args.properties?.action.enum?.includes('cancel'));
});

test('malformed discovery fields and recursive wrappers are inert in parser and direct validation', () => {
  const invalid = [
    { tool: 'tool_search', input: '', args: { server: '', scope: 'mcp' } },
    { tool: 'tool_search', input: '', args: { server: 'managed', scope: 'core' } },
    { tool: 'tool_search', input: '', args: { scope: 'elsewhere' } },
    { tool: 'tool_search', input: '', args: { limit: 1.5 } },
    { tool: 'tool_search', input: '', args: { limit: 0 } },
    { tool: 'tool_search', input: '', args: { tool: 'terminal', input: 'bad' } },
    { tool: 'tool_describe', input: 'files', content: 'execute' },
    { tool: 'tool_describe', input: 'files', args: { arguments: { tool: 'terminal' } } },
    { tool: 'tool_describe', input: 'constructor' },
    { tool: 'files', input: null },
    { tool: 'files', input: 'a', args: { offset: '1.5' } },
    { tool: 'tasks', input: 'a', args: { timeoutMs: 30001 } },
  ];
  for (const value of invalid) {
    assert.throws(() => validateToolRequest(value), /INVALID_INPUT|TOOL_UNAVAILABLE/);
    assert.deepEqual(loopRequests(JSON.stringify(value)), []);
  }
});

test('managed availability never exposes secrets or infers installed cloud connectors', () => {
  const policy = defaultPolicy();
  policy.features.googleWorkspace = false;
  delete policy.googleWorkspace;
  policy.mcpServers = [
    { name: 'synthetic', transport: 'http', url: 'https://fixture.invalid/secret-path', headers: { Authorization: 'SYNTHETIC_SECRET' } },
  ];
  const disabled = discoverTools({ tool: 'tool_search', input: '', args: { scope: 'mcp' } }, policy, 'ask', true);
  assert.deepEqual(disabled.managedMcp?.servers, []);
  policy.features.mcp = true;
  const visible = discoverTools({ tool: 'tool_search', input: '', args: { scope: 'mcp' } }, policy, 'ask', true);
  assert.deepEqual(visible.managedMcp?.servers, [{ name: 'synthetic', transport: 'http' }]);
  assert.doesNotMatch(JSON.stringify(visible), /SYNTHETIC_SECRET|secret-path|fixture.invalid/);
  const core = discoverTools({ tool: 'tool_search', input: '', args: { scope: 'core' } }, policy, 'plan', true);
  assert.equal(core.managedMcp, undefined);
  assert.equal(core.tools.find(t => t.name === 'patch')?.availability.reason, 'plan-mode-action-restricted');
  assert.equal(core.tools.find(t => t.name === 'tasks')?.scope, 'current-session-and-canonical-workspace');
  assert.equal(core.tools.find(t => t.name === 'google_workspace')?.availability.reason, 'GOOGLE_WORKSPACE_DISABLED');
  policy.features.googleWorkspace = true;
  assert.equal(
    discoverTools({ tool: 'tool_describe', input: 'google_workspace' }, policy, 'ask', true).tools[0].availability.reason,
    'GOOGLE_WORKSPACE_DISABLED',
    'a feature switch alone does not establish OAuth configuration',
  );
  policy.googleWorkspace = defaultPolicy().googleWorkspace;
  assert.equal(
    discoverTools({ tool: 'tool_describe', input: 'google_workspace' }, policy, 'ask', true).tools[0].availability.reason,
    'available-subject-to-request-gates',
    'the configured release exposes the adapter without claiming a connected account',
  );
});

test('search is concise while describe retains the canonical schema', () => {
  const policy = defaultPolicy();
  const result = discoverTools({ tool: 'tool_search', input: '' }, policy, 'ask', true);
  assert.equal(result.tools.length, LOOP_TOOLS.length);
  assert.equal(result.tools[0].inputSchema, undefined);
  assert.equal(result.executionGranted, false);
});

test('schedule is a web Cloud Workspace tool: known to the parser, unavailable in Desktop', () => {
  assert.ok((LOOP_TOOLS as readonly string[]).includes('schedule'));
  const request = {
    tool: 'schedule',
    input: 'สรุปงาน',
    content: 'ร่างสรุปงาน',
    args: { action: 'create', repeat: 'days', days: [1, 5], time: '08:30' },
  };
  validateToolRequest(request);
  assert.equal(loopRequests('```step-tool\n' + JSON.stringify(request) + '\n```').length, 1);
  for (const args of [
    { action: 'run' },
    { action: 'create', days: [7] },
    { action: 'create', repeat: 'monthly' },
    { action: 'update', enabled: 'no' },
  ])
    assert.throws(() => validateToolRequest({ tool: 'schedule', input: '', args }), /INVALID_INPUT/);
  const described = discoverTools({ tool: 'tool_describe', input: 'schedule' }, defaultPolicy(), 'ask', true);
  assert.equal(described.tools[0].availability.reason, 'TOOL_UNAVAILABLE');
});

test('doc_create is a protocol tool the web runs and Desktop lists as unavailable', () => {
  const markdown = '# บันทึกข้อความ\n\nเรื่อง ทดสอบ';
  const [request] = loopRequests(
    '```step-tool\n' +
      JSON.stringify({ tool: 'doc_create', input: 'บันทึก.docx', content: markdown, args: { documentTool: 'memo' } }) +
      '\n```',
  );
  assert.deepEqual(request, { tool: 'doc_create', input: 'บันทึก.docx', content: markdown, args: { documentTool: 'memo' } });
  assert.throws(
    () => validateToolRequest({ tool: 'doc_create', input: 'x.docx', content: markdown, args: { documentTool: 'poster' } }),
    /INVALID_INPUT/,
  );
  const described = discoverTools({ tool: 'tool_describe', input: 'doc_create' }, defaultPolicy(), 'ask', true).tools[0];
  assert.deepEqual(described.availability, { status: 'unavailable', reason: 'TOOL_UNAVAILABLE' });
});
