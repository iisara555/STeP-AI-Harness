import { toolArgsLimit, validateToolRequest } from './tool-registry';
import { repairNotes, repairToolRequest } from './tool-repair';

export type ToolTab = 'output' | 'browser' | 'terminal' | 'tasks' | 'files' | 'changes' | 'coding';
export type ToolRequest = { tool: 'browser' | 'terminal' | 'files' | 'changes'; input: string; content?: string };
export type BackgroundTask = {
  id: string;
  /** Agent ownership; legacy/user-started jobs are not visible to the agent. */
  sessionId?: string;
  command: string;
  cwd: string;
  status: 'running' | 'done' | 'failed' | 'cancelled' | 'interrupted';
  output: string;
  /** Characters discarded from the sanitized rolling log (absolute polling cursor). */
  outputOffset?: number;
  code?: number | null;
  at: string;
};
export type FileChange = {
  id: string;
  path: string;
  before: string;
  after: string;
  hash: string;
  root: string;
  at: string;
  binary?: string;
  snapshotId?: string;
};
export const LOOP_TOOLS = [
  'code_diagnostics',
  'code_symbols',
  'code_references',
  'repl_eval',
  'artifact_save',
  'artifact_read',
  'invoke_subagent',
  'tool_search',
  'tool_describe',
  'mcp_search',
  'mcp_call',
  'sandbox',
  'browser',
  'browser_control',
  'browser_vault',
  'google_workspace',
  'terminal',
  'files',
  'search_files',
  'patch',
  'changes',
  'tasks',
  'web_search',
  'web_fetch',
  'web_extract',
  'vision_analyze',
  'browser_vision',
  'image_generate',
  'media_create',
  'skill',
  'reference',
  'session_search',
  'memory',
  'doc_outline',
  'doc_section',
  'sheet_read',
  'sheet_edit',
  'sheet_create',
  'slides_create',
  'doc_create',
  'ask_user',
  'plan',
  'plan_update',
  'schedule',
  'snapshot',
  'read_remaining',
] as const;
export type LoopRequest = { tool: (typeof LOOP_TOOLS)[number]; input: string; content?: string; args?: Record<string, unknown> };
export type TaskAction = 'list' | 'status' | 'poll' | 'wait' | 'cancel';
export type TaskArgs = { action?: TaskAction; offset?: number; length?: number; timeoutMs?: number };
/** Shared protocol/host validation. Numeric limits cannot be relaxed by bypassing the parser. */
export function taskAction(input: string, args: Record<string, unknown> = {}): TaskAction {
  const action = args.action === undefined ? (input ? 'poll' : 'list') : args.action;
  if (typeof action !== 'string' || !['list', 'status', 'poll', 'wait', 'cancel'].includes(action) || (action !== 'list' && !input))
    throw new Error('INVALID_INPUT');
  for (const [key, min, max] of [
    ['offset', 0, Number.MAX_SAFE_INTEGER],
    ['length', 1, 40000],
    ['timeoutMs', 0, 30000],
  ] as const)
    if (args[key] !== undefined && (!Number.isSafeInteger(args[key]) || Number(args[key]) < min || Number(args[key]) > max))
      throw new Error('INVALID_INPUT');
  return action as TaskAction;
}
function withoutThink(text: string): string {
  if (!text || !/<\s*think\b/i.test(text)) return text;
  return text
    .split(/(```[\s\S]*?```)/g)
    .map((part, idx) => (idx % 2 === 1 ? part : part.replace(/<think>[\s\S]*?<\/think>\s*/gi, '')))
    .join('');
}

/**
 * The JSON objects that make up `text`, in order, when it is nothing but objects separated by whitespace (one per
 * line, as some models write several requests). Strings are skipped so braces inside them do not count.
 */
function jsonObjects(text: string): string[] | null {
  const objects: string[] = [];
  let i = 0;
  while (i < text.length) {
    while (i < text.length && /\s/.test(text[i])) i++;
    if (i === text.length) break;
    if (text[i] !== '{') return null;
    const start = i;
    let depth = 0;
    let inString = false;
    for (; i < text.length; i++) {
      const c = text[i];
      if (inString) {
        if (c === '\\') i++;
        else if (c === '"') inString = false;
      } else if (c === '"') inString = true;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) break;
    }
    if (depth !== 0) return null;
    objects.push(text.slice(start, ++i));
  }
  return objects;
}
const isToolObject = (body: string) => /^\{\s*"tool"\s*:/.test(body);
const toolName = (body: string) => {
  try {
    const value = JSON.parse(body);
    return value && typeof value.tool === 'string' ? value.tool : '';
  } catch {
    return '';
  }
};
/**
 * Read-only lookups the loop runs even when the model writes them as a bare line among its own words (before a
 * closing "รอสักครู่", between paragraphs) or in a ```json fence after a note. They change nothing, so reading
 * an example by mistake costs a turn at most; any other tool written that way is sent back to be written properly.
 */
const LOOKUP_TOOLS = new Set([
  'reference',
  'skill',
  'session_search',
  'read_remaining',
  'doc_outline',
  'doc_section',
  'sheet_read',
  'search_files',
  'artifact_read',
  'tool_search',
  'tool_describe',
]);
/**
 * Tool requests written outside a step-tool fence, wherever they are: a bare line that is nothing but request
 * objects, or a ```json / unlabelled fence that holds exactly one request. `raw` is the text that shows it.
 * Only known tool names count, so ordinary JSON data with a "tool" key is left alone.
 */
function looseBlocks(text: string) {
  const blocks: { raw: string; body: string }[] = [];
  for (const [idx, segment] of withoutThink(text)
    .split(/(```[\s\S]*?```)/g)
    .entries()) {
    if (idx % 2 === 1) {
      const fenced = /^```(?:json)?[ \t]*\n([\s\S]*?)```$/.exec(segment);
      const objects = fenced && isToolObject(fenced[1].trim()) ? jsonObjects(fenced[1].trim()) : null;
      if (objects?.length === 1 && LOOP_TOOLS.includes(toolName(objects[0]))) blocks.push({ raw: segment, body: objects[0] });
      continue;
    }
    for (const line of segment.split('\n')) {
      const trimmed = line.trim();
      if (!isToolObject(trimmed)) continue;
      const objects = jsonObjects(trimmed);
      if (objects?.length && objects.every(body => LOOP_TOOLS.includes(toolName(body))))
        blocks.push(...objects.map(body => ({ raw: line, body })));
    }
  }
  return blocks;
}
/**
 * Tool requests written without a step-tool fence. Smaller models (DeepSeek on the org gateway, Qwen) write them as
 * a ```json fence, an unlabelled fence or bare JSON, sometimes several at once, one per line. Read are:
 * - a reply that is nothing but such requests (one or more, bare or each in its own json/unlabelled fence);
 * - bare one-line requests that end a reply after a short note, each on its own line ("ขอเปิดเอกสารก่อน" then
 *   {"tool":...} lines). visibleStream hides these lines, so they must run, not end the task as its answer;
 * - otherwise, read-only lookups (LOOKUP_TOOLS) on their own line or in their own json fence anywhere in the reply.
 * Any other request inside a longer answer is not run here: brokenRequests reports it so the model writes it again.
 */
function looseRequest(text: string) {
  const cleaned = withoutThink(text).trim();
  const unfenced = cleaned.replace(/^```(?:json)?[ \t]*$/gm, '');
  const whole = jsonObjects(unfenced === cleaned ? cleaned : unfenced);
  if (whole?.length && whole.every(isToolObject)) return whole;
  if (!/```/.test(cleaned)) {
    const lines = cleaned.split('\n');
    const tail: string[] = [];
    while (lines.length && isToolObject(lines[lines.length - 1].trim())) {
      const objects = jsonObjects(lines[lines.length - 1].trim());
      if (objects?.length !== 1) break;
      tail.unshift(objects[0]);
      lines.pop();
    }
    if (tail.length) return tail;
  }
  return looseBlocks(cleaned)
    .filter(block => LOOKUP_TOOLS.has(toolName(block.body)))
    .map(block => block.body);
}
/**
 * The reply without tool requests written outside a step-tool fence (bare request lines, json-fenced requests).
 * What the employee reads must never be a raw {"tool":...} line: while streaming they are hidden, so a final answer
 * that still holds one (a request the loop did not run) drops it the same way.
 */
export function withoutLooseRequests(text: string) {
  const blocks = looseBlocks(text);
  if (!blocks.length) return text;
  let out = text;
  for (const raw of new Set(blocks.map(block => block.raw)))
    out = out
      .split(raw + '\n')
      .join('')
      .split(raw)
      .join('');
  return out.replace(/\n{3,}/g, '\n\n').trim();
}
/** Extract `<tool_use>...</tool_use>` and `<tool_call>...</tool_call>` payloads outside fenced code blocks. */
function xmlToolRequests(text: string): string[] {
  if (!text || (!/<tool_use\b/i.test(text) && !/<tool_call\b/i.test(text))) return [];
  const bodies: string[] = [];
  for (const [idx, segment] of text.split(/(```[\s\S]*?```)/g).entries()) {
    if (idx % 2 === 1) continue;
    for (const match of segment.matchAll(/<(tool_use|tool_call)\b[^>]*>\s*([\s\S]*?)\s*(?:<\/\1\s*>|$)/gi)) {
      const body = match[2].trim();
      if (body.startsWith('{')) bodies.push(body);
    }
  }
  return bodies;
}
/** Parse explicit protocol fences, XML tool tags, or a reply made of a single tool request. All arguments are still validated by the host. */
export function loopRequests(text: string): LoopRequest[] {
  const requests: LoopRequest[] = [];
  // A model may open the fence mid-sentence and end its reply without closing it; the last fence then runs to the end.
  const fenced = [...text.matchAll(/```step-tool[ \t]*\n([\s\S]*?)(?:```|$)/g)].map(match => match[1].trim());
  const candidates = fenced.length ? fenced : xmlToolRequests(text);
  for (const body of candidates.length ? candidates : looseRequest(text)) {
    if (body.length > 250_000) continue;
    try {
      const { value: r, notes } = repairToolRequest(JSON.parse(body)) as { value: any; notes: string[] };
      if (!r || !LOOP_TOOLS.includes(r.tool) || typeof r.input !== 'string' || r.input.length > 2000 || r.input.includes('\0')) continue;
      if (r.content !== undefined && (typeof r.content !== 'string' || r.content.length > 200_000)) continue;
      if (
        r.args !== undefined &&
        (!r.args || typeof r.args !== 'object' || Array.isArray(r.args) || JSON.stringify(r.args).length > toolArgsLimit(r.tool, r.input))
      )
        continue;
      validateToolRequest(r);
      if (r.tool === 'tasks') taskAction(r.input, r.args);
      const request: LoopRequest = {
        tool: r.tool as LoopRequest['tool'],
        input: r.input,
        ...(r.content !== undefined ? { content: r.content } : {}),
        ...(r.args ? { args: r.args } : {}),
      };
      if (notes.length) repairNotes.set(request, notes);
      requests.push(request);
    } catch {
      /* Malformed proposals are inert. */
    }
    if (requests.length === 8) break;
  }
  return requests;
}
/**
 * Why the step-tool blocks of a reply could not be read, one entry per block the loop would skip. A reply whose only
 * request is broken (often a long file whose quotes or line breaks were not escaped in JSON) must not end the task as
 * an answer: the person would see an empty reply, since tool blocks are hidden.
 */
export function brokenRequests(text: string, trace?: string[]): string[] {
  const problems: string[] = [];
  for (const match of text.matchAll(/```step-tool[ \t]*\n([\s\S]*?)(?:```|$)/g)) {
    const body = match[1].trim();
    if (loopRequests('```step-tool\n' + body + '\n```').length) continue;
    try {
      const r = repairToolRequest(JSON.parse(body)).value as any;
      let field = '';
      let schemaField = false;
      try {
        if (r && LOOP_TOOLS.includes(r.tool)) validateToolRequest(r);
      } catch (error) {
        field = String((error as { field?: unknown }).field || '').slice(0, 120);
        schemaField = (error as { schemaField?: boolean }).schemaField === true;
      }
      // Only schema-defined fields can reach a stored trace. Unknown keys may contain a path or task text.
      trace?.push(
        !r || !LOOP_TOOLS.includes(r.tool)
          ? 'unknown tool'
          : schemaField
            ? 'invalid field: ' + field
            : field
              ? 'unknown field'
              : 'invalid fields or size limit',
      );
      problems.push(
        !r || !LOOP_TOOLS.includes(r.tool)
          ? `unknown tool ${JSON.stringify(String(r?.tool ?? '')).slice(0, 60)}`
          : field
            ? `invalid field: ${field}`
            : 'invalid fields or a value over its size limit (input 2000, content 200000 characters, args 30000 or 220000 for large document edits and Sheets value writes)',
      );
    } catch (error) {
      trace?.push('invalid JSON: syntax error');
      problems.push('invalid JSON: ' + String((error as Error).message).slice(0, 200));
    }
  }
  // A request written outside a step-tool fence that the loop does not read (it sits inside a longer answer, or the
  // reply also has step-tool fences) would otherwise be shown to the employee as raw JSON.
  const fencedOrTagged = /```step-tool[ \t]*\n/.test(text) || xmlToolRequests(text).length > 0;
  const taken = new Set(fencedOrTagged ? [] : looseRequest(text));
  for (const block of looseBlocks(text))
    if (!taken.has(block.body)) {
      trace?.push('request outside a step-tool fence');
      problems.push(
        `request for tool ${JSON.stringify(toolName(block.body))} written outside a step-tool fence was not run: if it is still needed, send it again inside a \`\`\`step-tool fence; never show it in the answer`,
      );
    }
  return problems;
}
export function toolRequests(text: string): ToolRequest[] {
  const results: ToolRequest[] = [];
  for (const match of text.matchAll(/```step-tool\s*\n([\s\S]*?)```/g)) {
    try {
      const v = JSON.parse(match[1]);
      if (
        ['browser', 'terminal', 'files', 'changes'].includes(v.tool) &&
        typeof v.input === 'string' &&
        v.input.length <= 2000 &&
        (v.content === undefined || (typeof v.content === 'string' && v.content.length <= 200000))
      )
        results.push({ tool: v.tool, input: v.input, ...(v.content !== undefined ? { content: v.content } : {}) });
    } catch {
      /* Malformed requests remain inert chat text. */
    }
  }
  return results.slice(0, 8);
}

/**
 * What the employee sees of a reply while it streams: the model's own words, without the tool requests it writes
 * between them (step-tool fences, a json fence or bare JSON holding {"tool": ...}), including one still being typed.
 */
export function visibleStream(text: string) {
  // Preserve <think> text inside fenced code examples while stripping reasoning and internal document envelopes outside fences.
  let shown = text
    .split(/(```[\s\S]*?```)/g)
    .map((segment, index) =>
      index % 2 === 1
        ? segment
        : segment
            .replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '')
            .replace(/<document_patch>[\s\S]*?(?:<\/document_patch>|$)/gi, '')
            .replace(/<document_review>[\s\S]*?(?:<\/document_review>|$)/gi, '')
            .replace(/<\/?document_draft>/gi, '')
            .replace(/<(tool_use|tool_call)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '')
            .replace(/<(?:\/?document_(?:draft|patch|review)|\/?think|\/?tool_(?:use|call))[^>]*$/i, ''),
    )
    .join('')
    .replace(/```(?:step-tool|json)?[ \t]*\n?\s*\{\s*"tool"\s*:[\s\S]*?(?:```|$)/g, '')
    .replace(/```step-tool[\s\S]*?(?:```|$)/g, '')
    .replace(/```claim-update[\s\S]*?(?:```|$)/g, '')
    .replace(/(^|\n)[ \t]*\{\s*"tool"\s*:[\s\S]*?(?=\n\n|$)/g, '$1');
  // A fence just opened (its language not yet known) may still become a tool request; wait for the next characters.
  if ((shown.match(/```/g) || []).length % 2 === 1) shown = shown.replace(/```[a-z-]*$/, '');
  return shown
    .replace(/(?<!`)`{1,2}$/, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
