/**
 * Native tool loop (phase 2 of the Hermes Agent comparison, docs/desktop-tool-loop.md). Hermes offers each tool as its
 * own function with a typed schema and keeps the conversation as role-separated messages: the model's own calls and
 * words are an assistant turn, each result a `role: "tool"` message tied to its call. With the per-model switch on,
 * an OpenAI-compatible connection gets the same: the core office tools as functions generated from TOOL_REGISTRY (one
 * source for the schema the host validates), `step_tool` for every other tool, and each call answered during the
 * provider turn through ToolLoop.bridgeCall, so every gate, consent and privacy check is the one step-tool requests use.
 */
import { LOOP_TOOLS } from '../src/tools';
import { TOOL_REGISTRY } from '../src/tool-registry';

/** The office tools offered as their own functions; the rest stay behind step_tool (and tool_search / tool_describe). */
export const CORE_NATIVE_TOOLS = [
  'reference',
  'skill',
  'files',
  'search_files',
  'patch',
  'changes',
  'sheet_read',
  'sheet_create',
  'doc_outline',
  'doc_section',
  'read_remaining',
  'session_search',
  'web_search',
  'web_fetch',
  'ask_user',
  'plan',
  'plan_update',
  'artifact_save',
  'tool_search',
  'tool_describe',
] as const;

/** What `input` holds for each core tool (the registry describes args only). */
const INPUT: Record<string, string> = {
  reference: 'Registered STeP document ID from the index; empty with args.action=catalog.',
  skill: 'Registered Skill ID; empty with args.action=catalog.',
  files: 'Workspace-relative path: a file to read, or a folder with args.action=list.',
  search_files: 'Workspace-relative folder to search, default ".".',
  patch: 'Existing workspace text file path.',
  changes: 'Workspace-relative path to stage with content; empty with args.action=list|diff.',
  sheet_read: 'Workspace .xlsx path.',
  sheet_create: 'New .xlsx path in the workspace.',
  doc_outline: 'Workspace DOCX or PDF path.',
  doc_section: 'Workspace DOCX or PDF path.',
  read_remaining: 'Result ID of an earlier paged result.',
  session_search: 'Search words, may be empty; a task id with args.action=read.',
  web_search: 'Short public search query; never private or STeP-internal details.',
  web_fetch: 'Public http(s) URL.',
  ask_user: 'The question for the employee.',
  plan: 'The plan for the employee to review.',
  plan_update: 'Task number of the approved plan.',
  artifact_save: 'Artifact name.',
  tool_search: 'Short keywords, or empty to list core tools.',
  tool_describe: 'Exact tool name.',
};
/** Tools that take a text body in `content`. */
const CONTENT: Record<string, string> = {
  changes: 'The whole new text of the file.',
  plan_update: 'One-line result or reason.',
  artifact_save: 'The artifact body (HTML or code).',
};

type Schema = Record<string, unknown>;
/** Registry schemas name an enum without a type; function schemas want one. */
function clean(schema: Schema): Schema {
  const out: Schema = { ...schema };
  if (Array.isArray(out.enum) && !out.type) out.type = 'string';
  if (out.properties && typeof out.properties === 'object')
    out.properties = Object.fromEntries(Object.entries(out.properties as Record<string, Schema>).map(([k, v]) => [k, clean(v)]));
  if (out.items && typeof out.items === 'object') out.items = clean(out.items as Schema);
  return out;
}

function toolFunction(name: string) {
  const entry = TOOL_REGISTRY[name];
  const args = entry.inputSchema.properties.args as Schema;
  const properties: Record<string, Schema> = { input: { type: 'string', description: INPUT[name] || 'Tool input.' } };
  if (CONTENT[name]) properties.content = { type: 'string', description: CONTENT[name] };
  if (Object.keys((args.properties as object) || {}).length) properties.args = clean({ type: 'object', properties: args.properties });
  return {
    type: 'function',
    function: { name, description: entry.description, parameters: { type: 'object', properties, required: ['input'] } },
  } as const;
}

/**
 * The functions for one run: each core tool the run may use, then step_tool for the others (an enum of their names).
 * `names` defaults to every loop tool.
 */
export function nativeToolFunctions(names: readonly string[] = LOOP_TOOLS) {
  const offered = names.filter(name => Object.hasOwn(TOOL_REGISTRY, name));
  const core: string[] = CORE_NATIVE_TOOLS.filter(name => offered.includes(name));
  const rest = offered.filter(name => !core.includes(name));
  return [
    ...core.map(toolFunction),
    ...(rest.length
      ? [
          {
            type: 'function',
            function: {
              name: 'step_tool',
              description:
                'Run any other STeP host tool by name. The tool rules in the system prompt describe its input and args; tool_describe returns its schema.',
              parameters: {
                type: 'object',
                properties: {
                  tool: { type: 'string', enum: rest },
                  input: { type: 'string' },
                  content: { type: 'string' },
                  args: { type: 'object' },
                },
                required: ['tool', 'input'],
              },
            },
          } as const,
        ]
      : []),
  ];
}

export const NATIVE_LOOP_RULE =
  'Tools in this conversation are functions: call the function named for the tool (step_tool runs any tool without its own function) instead of writing a step-tool fence; this replaces the fence instruction above. Each result comes back as a tool message for that call. Make every independent call in the same reply; a call that needs an earlier result waits for it. Keep calling until the work is done, then write the answer for the employee without tool calls.';

/**
 * True when the organization's AI gateway lists the run's model with the native tool loop (its per-model
 * nativeToolLoop setting, sent as native_tool_loop: true beside native_tool_calls).
 */
export const nativeToolLoopModel = (connection: {
  model: string;
  models?: { id: string; nativeToolCalls?: boolean; nativeToolLoop?: boolean }[];
}) => connection.models?.some(m => m.id === connection.model && m.nativeToolCalls === true && m.nativeToolLoop === true) === true;
