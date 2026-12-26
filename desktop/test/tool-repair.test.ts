import test from 'node:test';
import assert from 'node:assert/strict';
import { brokenRequests, loopRequests } from '../src/tools';
import { repairNotes, repairToolRequest } from '../src/tool-repair';
import { ToolLoop } from '../electron/tool-loop';

const fenced = (value: unknown) => '```step-tool\n' + JSON.stringify(value) + '\n```';
const one = (value: unknown) => {
  const requests = loopRequests(fenced(value));
  assert.equal(requests.length, 1, JSON.stringify(value));
  return requests[0];
};

test('a tool name from another harness runs the STeP tool with the same meaning', () => {
  assert.deepEqual(one({ tool: 'read_file', input: 'notes.md' }), { tool: 'files', input: 'notes.md' });
  assert.equal(one({ tool: 'bash', input: 'ls' }).tool, 'terminal');
  assert.equal(one({ tool: 'Web-Search', input: 'วันหยุดราชการ 2027' }).tool, 'web_search');
  assert.equal(one({ tool: 'functions.skill', input: 'step-tor' }).tool, 'skill');
  const request = one({ tool: 'load_skill', input: 'step-tor' });
  assert.match(repairNotes.get(request)!.join(), /ran skill for "load_skill"/);
});

test('an unknown name stays unknown and is reported, never guessed', () => {
  assert.equal(loopRequests(fenced({ tool: 'delete_everything', input: 'x' })).length, 0);
  assert.match(brokenRequests(fenced({ tool: 'delete_everything', input: 'x' }))[0], /unknown tool/);
  // The bare {"name": ...} shape of a JSON example in an answer is still not a request.
  assert.equal(loopRequests('```json\n{"name":"x"}\n```').length, 0);
});

test('the function-call shape becomes a step-tool request', () => {
  assert.deepEqual(one({ name: 'reference', arguments: { input: 'hr-leave', action: 'outline' } }), {
    tool: 'reference',
    input: 'hr-leave',
    args: { action: 'outline' },
  });
  assert.deepEqual(one({ name: 'skill', arguments: JSON.stringify({ skill: 'step-tor' }) }), { tool: 'skill', input: 'step-tor' });
});

test('a missing input is taken only from the tool’s own name for it', () => {
  assert.deepEqual(one({ tool: 'files', path: 'a/b.md' }), { tool: 'files', input: 'a/b.md' });
  assert.deepEqual(one({ tool: 'web_search', args: { query: 'ราคาทอง' } }), { tool: 'web_search', input: 'ราคาทอง' });
  assert.deepEqual(one({ tool: 'files', args: { input: 'x.md', action: 'read' } }), {
    tool: 'files',
    input: 'x.md',
    args: { action: 'read' },
  });
  // search_files has no unambiguous name for its folder, so a stray "query" is not guessed into input.
  assert.equal(loopRequests(fenced({ tool: 'search_files', query: 'ลา' })).length, 0);
});

test('argument types follow the published schema', () => {
  assert.deepEqual(one({ tool: 'session_search', input: 'TOR', args: { limit: '3' } }).args, { limit: 3 });
  assert.deepEqual(one({ tool: 'search_files', input: '.', args: '{"pattern":"ลา","maxResults":"20","regex":"false"}' }).args, {
    pattern: 'ลา',
    maxResults: 20,
    regex: false,
  });
  assert.deepEqual(one({ tool: 'reference', input: 'hr-leave', action: 'Outline' }).args, { action: 'outline' });
  assert.deepEqual(one({ tool: 'reference', input: 'hr-leave', args: { section: null } }), { tool: 'reference', input: 'hr-leave' });
  assert.deepEqual(one({ tool: 'patch', input: 'a.md', args: { old_str: 'a', new_str: 'b' } }).args, { old_string: 'a', new_string: 'b' });
  // Text that is not a number stays text, so the schema still refuses it with the field named.
  assert.equal(loopRequests(fenced({ tool: 'session_search', input: 'TOR', args: { limit: 'ten' } })).length, 0);
  assert.match(brokenRequests(fenced({ tool: 'session_search', input: 'TOR', args: { limit: 'ten' } }))[0], /limit must be an integer/);
});

test('repair never touches what is not a request', () => {
  for (const value of [null, 3, 'x', [1], { foo: 1 }]) assert.deepEqual(repairToolRequest(value), { value, notes: [] });
  const ok = { tool: 'skill', input: 'step-tor' };
  assert.deepEqual(repairToolRequest(ok), { value: ok, notes: [] });
});

test('a repaired request runs through the same host gates and its result says what was repaired', async () => {
  const seen: string[] = [];
  const loop = new ToolLoop({
    enabled: () => true,
    check: async () => {},
    readOnly: () => true,
    execute: async request => {
      seen.push(request.tool);
      return 'contents';
    },
    outgoing: async text => text,
  });
  const prompts: string[] = [];
  const replies = [fenced({ tool: 'read_file', path: 'a.md' }), 'คำตอบ'];
  const answer = await loop.run('task', async prompt => (prompts.push(prompt), replies.shift()!), new AbortController().signal);
  assert.equal(answer, 'คำตอบ');
  assert.deepEqual(seen, ['files']);
  assert.match(prompts[1], /Your request was repaired before it ran/);
  assert.match(prompts[1], /ran files for \\"read_file\\"/);
});

test('browser rules go only to conversations with web-page work, and stay once they do', async () => {
  const { needsBrowserRules } = await import('../electron/tool-loop');
  assert.equal(needsBrowserRules(['ร่างบันทึกข้อความขออนุมัติจัดซื้อ', 'ตรวจใบเสร็จนี้ให้หน่อย']), false);
  assert.equal(needsBrowserRules(['ลาพักร้อนได้กี่วัน']), false);
  for (const text of [
    'เปิดเว็บ step.cmu.ac.th',
    'https://example.com',
    'ช่วยกรอกแบบฟอร์มออนไลน์',
    'สั่งอาหารให้หน่อย',
    'login เข้าระบบ MIS',
  ])
    assert.equal(needsBrowserRules(['ร่างบันทึก', text]), true, text);
});

test('small models are told the exact request form', async () => {
  const { smallModel } = await import('../electron/tool-loop');
  for (const model of [
    'qwen3.5:4b',
    'Qwen3.5-4B',
    'hf.co/unsloth/Qwen3.5-2B-GGUF:Q4_K_M',
    'gemma-3-12b-it',
    'gemini-3.8-flash-lite',
    'gpt-5-mini',
  ])
    assert.equal(smallModel(model), true, model);
  for (const model of ['gemini-3.8-flash-medium', 'claude-opus-5-5', 'qwen3.5-27b', 'deepseek-v4.1-flash', 'step-chat', '', undefined])
    assert.equal(smallModel(model), false, String(model));
});

test('coding, artifact and google_workspace tool calls repair cleanly', () => {
  assert.deepEqual(one({ tool: 'google_workspace', args: { action: 'list' } }), {
    tool: 'google_workspace',
    input: '',
    args: { action: 'list' },
  });
  assert.deepEqual(one({ tool: 'google_workspace', operation: 'gmail.list', account: 'h1' }), {
    tool: 'google_workspace',
    input: 'gmail.list',
    args: { account: 'h1' },
  });
  assert.deepEqual(one({ tool: 'run_js', code: '1 + 2' }), {
    tool: 'repl_eval',
    input: '1 + 2',
  });
  assert.deepEqual(one({ tool: 'save_artifact', input: 'calc', title: 'Calc', kind: 'html', content: '<html/>' }), {
    tool: 'artifact_save',
    input: 'calc',
    content: '<html/>',
    args: { title: 'Calc', kind: 'html' },
  });
});

test('large payloads (>30 KB) and dot-style coding aliases parse and hoist cleanly', () => {
  const html45k = '<p>' + 'ก'.repeat(45_000) + '</p>';
  const saved = one({ tool: 'artifact_save', input: 'big-ui', args: { title: 'Big UI', kind: 'html', content: html45k } });
  assert.equal(saved.tool, 'artifact_save');
  assert.equal(saved.content, html45k);
  assert.deepEqual(saved.args, { title: 'Big UI', kind: 'html' });

  const js40k = 'const x = "' + 'a'.repeat(40_000) + '"; x.length';
  const repl = one({ tool: 'repl_eval', input: '', args: { code: js40k } });
  assert.equal(repl.tool, 'repl_eval');
  assert.equal(repl.content, js40k);

  const bigOld = 'x'.repeat(35_000);
  const bigNew = 'y'.repeat(35_000);
  const patched = one({ tool: 'patch', input: 'app.ts', args: { old_string: bigOld, new_string: bigNew } });
  assert.equal(patched.tool, 'patch');
  assert.equal(patched.args?.old_string, bigOld);

  assert.equal(one({ tool: 'file.read', input: 'a.ts' }).tool, 'files');
  assert.equal(one({ tool: 'file.write', input: 'a.ts', content: 'hi' }).tool, 'changes');
  assert.equal(one({ tool: 'file.edit', input: 'a.ts', args: { old_string: 'a', new_string: 'b' } }).tool, 'patch');
  assert.equal(one({ tool: 'shell.run', input: 'npm test' }).tool, 'terminal');
});

test('a list over its limit says how many items it may hold', () => {
  const sections = ['4.1', '4.2', '4.3', '4.4', '4.5', '4.6'];
  assert.match(
    brokenRequests(fenced({ tool: 'reference', input: 'hr-leave', args: { sections } }))[0],
    /args\.sections must be an array of at most 5 items/,
  );
});

test('why requests could not be read is kept in the loop stats without the words in them', async () => {
  const loop = new ToolLoop({
    enabled: () => true,
    check: async () => {},
    readOnly: () => true,
    execute: async () => 'contents',
    outgoing: async text => text,
  });
  const broken = '```step-tool\n{"tool":"reference","input":"ลาพักผ่อน "ข้อ 4.4" ของฉัน"}\n```';
  const replies = [broken, fenced({ tool: 'reference', input: 'hr-leave', args: { action: 'nope' } }), 'คำตอบ'];
  await loop.run('task', async () => replies.shift()!, new AbortController().signal);
  const notes = loop.stats.unreadable!;
  assert.equal(notes.length, 2);
  assert.match(notes[0], /^invalid JSON: /);
  assert.doesNotMatch(notes.join(), /ลาพักผ่อน|ของฉัน/);
  assert.equal(notes[1], 'invalid field: args.action must be catalog|outline');
});

test('untrusted field names, tool names and JSON fragments never enter persisted diagnostics', async () => {
  const loop = new ToolLoop({
    enabled: () => true,
    check: async () => {},
    readOnly: () => true,
    execute: async () => 'contents',
    outgoing: async text => text,
  });
  const malformed = [
    fenced({ tool: 'tool_search', input: 'lookup', args: { 'draft/example.txt': 'synthetic' } }),
    fenced({ tool: 'tool_search', input: 'lookup', args: { ['private-key-' + 'x'.repeat(200)]: true } }),
    fenced({ tool: 'private-name', input: 'x' }),
    '```step-tool\n{"tool":private-text}\n```',
  ].join('\n');
  const replies = [malformed, 'คำตอบ'];
  await loop.run('task', async () => replies.shift()!, new AbortController().signal);
  assert.equal(loop.stats.unreadable?.length, 4);
  assert.doesNotMatch(JSON.stringify(loop.stats), /draft|example\.txt|private|synthetic/);
  assert.match(brokenRequests(malformed)[0], /draft\/example\.txt/, 'the transient hint still identifies the field to repair');
});

test('doc_create takes a document written under args.content as its content', () => {
  const request = one({ tool: 'create_docx', input: 'สรุป.docx', args: { content: '# สรุป' } });
  assert.deepEqual(request, { tool: 'doc_create', input: 'สรุป.docx', content: '# สรุป' });
});
