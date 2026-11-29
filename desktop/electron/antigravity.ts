import { spawn } from 'node:child_process';
import { chmod, copyFile, mkdir, mkdtemp, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { scrub, explainRuntimeFailure } from './diagnostics';
import type { Connection, ModelOption, VisionInput } from '../src/types';
import { providerSessionKey, type ProviderAdapter, type ProviderContext, type ProviderSession, type TokenCount } from './providers';
import { combineUsage } from './usage';
import { ProviderPromptLimitError, tokens } from './compact';
import { effortInModel } from './effort';
import { jsonSchemaInstruction, strictJsonSchema } from './json-schema';
import { AntigravityMcpBridge, isGovernedBridgeTool, type GovernedBridgeExecutor } from './antigravity-mcp-bridge';
import {
  IMAGE_PERMISSION,
  IMAGE_RULES,
  IMAGE_SERVER,
  IMAGE_TOOL,
  IMAGE_TURN_NOTE,
  brainReadRules,
  checkImages,
  imageSchemaFile,
  mediaStepsDir,
  writeImageServer,
} from './antigravity-image-mcp';

const LIMIT = 4_000_000;
// Fixed protocol stages help diagnose a failure without retaining prompts, tool arguments or Google results.
const invalidStream = (stage: string) =>
  Object.assign(new Error('PROVIDER_STREAM_INVALID'), { detail: [`Antigravity protocol: ${stage}`] });
/** The `--effort` levels agy accepts (`agy --help`, 1.2.17 and 1.3.2). */
export const ANTIGRAVITY_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
/** `--effort`, unless the model id already names a level: agy refuses both together. */
const effortArgs = (model: string | undefined, effort: string | undefined) => (effort && !effortInModel(model) ? ['--effort', effort] : []);
const AGENT = 'step-draft';
const TEXT_TRANSPORT_RULES = `Native tools are unavailable in this STeP connection, including finish, file access, commands, MCP and native web search. Return the host's requested text format, including JSON when required. If the host supplied tools, request only those tools using fenced step-tool JSON in your text, never native function calls. Do not invent current facts or claim a search was performed. For fresh information without supplied evidence, ask for a source or explain that live search requires a supported connection.`;
const NATIVE_BRIDGE_RULES = `Built-in native tools (direct file access, shell commands, web search, web fetch, browser) are disabled. When the host supplies tools, call the governed MCP bridge with call_mcp_tool, ServerName "step_host", ToolName "step_host" and Arguments {"tool":"<name>","input":"<string>","content":"<optional>","args":{...}}, or emit a fenced step-tool JSON block. That is the whole schema: do not read a schema file first. Every tool call is checked by STeP host permissions, authority and privacy rules.`;
const TOOL_RECOVERY_RULES = `The previous attempt was stopped because it requested a native tool. No native tool result is available. Answer the original request in its required text format or use the host's step-tool text protocol if supplied. Do not repeat the native tool call.`;
export const ANTIGRAVITY_DENY = ['read_file', 'write_file', 'read_url', 'execute_url', 'command', 'unsandboxed', 'mcp'].map(
  action => `${action}(*)`,
);
/** The one MCP tool the governed bridge exposes, as an agy permission rule. */
export const STEP_HOST_PERMISSION = 'mcp(step_host/step_host)';

/**
 * agy's permission mode for a run. Headless `strict` auto-denies every tool that needs the `mcp` permission, whatever
 * the allow list says (agy 1.3.2 on a signed-in Windows device, 2026-10-31: "a tool required the "mcp" permission that
 * headless mode cannot prompt for, so it was auto-denied"), so a run with the governed bridge uses `request-review`,
 * which honours `mcp(step_host/step_host)`. Every native action namespace stays denied either way, and agy refused a
 * built-in read, URL read and the schema-file read under it in the same check. Tools outside those namespaces (such as
 * search_web) are stopped by the host on their first step in both modes.
 */
export const antigravityToolPermission = (bridge: boolean, images = false, audio = false) =>
  bridge || images || audio ? 'request-review' : 'strict';

/** agy's on-demand schema file for the step_host tool in an isolated home; agy may read it before call_mcp_tool. */
export const stepHostSchemaFile = (home: string) => join(home, '.gemini', 'antigravity-cli', 'mcp', 'step_host', 'step_host.json');

/**
 * The permissions written to each isolated agy settings file. agy evaluates Deny > Ask > Allow and `mcp(*)` matches
 * every MCP tool, so a deny list holding `mcp(*)` would also refuse the bridge that the allow list names. With the
 * bridge on, MCP is therefore left out of deny and only `step_host` is allowed. Any other MCP tool matches no rule:
 * agy treats an unconfigured MCP call as Ask, which a headless run cannot answer and soft-denies. The isolated MCP
 * config and the agent's `mcpServers` list only step_host, and the host stops the run on the first tool step that is
 * not step_host (`TOOL_DENIED`). Without the bridge, every MCP tool stays denied.
 */
export function antigravityPermissions(bridge: boolean, images?: { home: string }, audio?: { path: string }) {
  if (!bridge && !images && !audio) return { allow: [] as string[], ask: [] as string[], deny: ANTIGRAVITY_DENY };
  const audioRules = audio
    ? (() => {
        const fwd = audio.path.replace(/\\/g, '/');
        return fwd === audio.path ? [`read_file(${audio.path})`] : [`read_file(${audio.path})`, `read_file(${fwd})`];
      })()
    : [];
  return {
    allow: [
      ...(bridge ? [STEP_HOST_PERMISSION] : []),
      ...(images ? [IMAGE_PERMISSION, ...brainReadRules(images.home)] : []),
      ...audioRules,
    ],
    ask: [] as string[],
    // With attached pictures agy must read back the media file it saved for the image tool's result (it refused that
    // read under read_file(*), 2026-10-31), so reads are allowed only under its own brain folder. For meeting audio
    // transcription, reads are allowed only for the single staged audio file in the throwaway workspace; every other
    // native namespace (write_file, read_url, execute_url, command, unsandboxed, mcp) stays denied and the host stops
    // any view_file/read_file step naming a different path.
    deny: ANTIGRAVITY_DENY.filter(rule => (!(bridge || images) || rule !== 'mcp(*)') && (!(images || audio) || rule !== 'read_file(*)')),
  };
}

/** The employee's real home, where agy keeps its sign-in. */
function profileHome() {
  try {
    return userInfo().homedir;
  } catch {
    return homedir();
  }
}

const TOKEN_FILE = join('.gemini', 'antigravity-cli', 'antigravity-oauth-token');

/**
 * Lets an isolated run see the sign-in made with the real profile. agy keeps it in the OS keyring, or in a token file
 * under the real home when the keyring is unavailable or timed out. macOS looks for the login keychain under
 * $HOME/Library/Keychains, which the isolated HOME hides, so that one folder is linked back to the real one.
 */
async function shareSignIn(home: string, profile: string, platform: NodeJS.Platform) {
  if (!profile || resolve(profile) === resolve(home)) return;
  try {
    await copyFile(join(profile, TOKEN_FILE), join(home, TOKEN_FILE));
    await chmod(join(home, TOKEN_FILE), 0o600);
  } catch {
    /* No token file: the keyring holds the sign-in. */
  }
  const keychains = join(profile, 'Library', 'Keychains');
  if (platform === 'darwin' && existsSync(keychains)) {
    await mkdir(join(home, 'Library'), { recursive: true });
    await symlink(keychains, join(home, 'Library', 'Keychains')).catch(() => {});
  }
}

/** Native credentials stay in the OS keyring. Configuration and request state are isolated per invocation. */
export async function antigravityHome(
  context: Pick<ProviderContext, 'cwd' | 'env' | 'system'> & {
    nativeBridge?: GovernedBridgeExecutor;
    signal?: AbortSignal;
    images?: VisionInput[];
    stagedAudio?: { fileName: string; bytes: Buffer };
  },
  profile = { home: profileHome(), platform: process.platform },
) {
  const base = resolve(context.cwd);
  const home = await mkdtemp(join(base, 'antigravity-'));
  const cwd = join(home, 'workspace');
  const settings = join(home, '.gemini', 'antigravity-cli', 'settings.json');
  const agent = join(home, '.gemini', 'config', 'agents', AGENT, 'agent.md');
  let bridge: AntigravityMcpBridge | undefined;
  let stagedAudioPath: string | undefined;
  const close = async () => {
    if (dirname(resolve(home)) !== base || !home.startsWith(join(base, 'antigravity-'))) throw new Error('INVALID_RUNTIME_HOME');
    await bridge?.close().catch(() => {});
    // Remove the link to the real keychain folder first, so nothing below it can ever be deleted.
    await unlink(join(home, 'Library', 'Keychains')).catch(() => {});
    await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  try {
    await mkdir(cwd, { recursive: true });
    await mkdir(dirname(settings), { recursive: true });
    await mkdir(dirname(agent), { recursive: true });
    // agy skips its background updater when this file was touched in the last 15 minutes. Each run has a fresh home,
    // so without it every message started `agy --bg-updater`, which flashed a console window on Windows.
    // AGY_CLI_DISABLE_AUTO_UPDATE below does not stop that spawn (checked with the Windows 1.2.17 binary).
    await writeFile(join(dirname(settings), 'last_check.timestamp'), '');
    if (context.stagedAudio) {
      if (!/^meeting\.(?:mp3|m4a|wav|ogg|webm|flac|aac)$/i.test(context.stagedAudio.fileName)) {
        throw new Error('AUDIO_FORMAT_INVALID');
      }
      stagedAudioPath = join(cwd, context.stagedAudio.fileName);
      await writeFile(stagedAudioPath, context.stagedAudio.bytes, { mode: 0o600 });
    }
    const bridgeConfig = context.nativeBridge
      ? await (bridge = new AntigravityMcpBridge(context.nativeBridge, context.signal)).start(home)
      : undefined;
    const imageConfig = context.images?.length ? await writeImageServer(home, context.images) : undefined;
    await writeFile(
      settings,
      JSON.stringify({
        toolPermission: antigravityToolPermission(Boolean(bridgeConfig), Boolean(imageConfig), Boolean(stagedAudioPath)),
        artifactReviewPolicy: 'asks-for-review',
        allowNonWorkspaceAccess: false,
        permissions: antigravityPermissions(
          Boolean(bridgeConfig),
          imageConfig ? { home } : undefined,
          stagedAudioPath ? { path: stagedAudioPath } : undefined,
        ),
      }),
      { mode: 0o600 },
    );
    if (bridgeConfig || imageConfig) {
      const mcpPayload = JSON.stringify({
        mcpServers: {
          ...(bridgeConfig
            ? {
                step_host: {
                  command: bridgeConfig.command,
                  args: bridgeConfig.args,
                  env: bridgeConfig.env,
                },
              }
            : {}),
          ...(imageConfig ? { [IMAGE_SERVER]: imageConfig } : {}),
        },
      });
      await writeFile(join(dirname(settings), 'mcp_config.json'), mcpPayload, { mode: 0o600 });
      await writeFile(join(home, '.gemini', 'config', 'mcp_config.json'), mcpPayload, { mode: 0o600 });
    }
    // Declare only harmless finish (plus governed step_host when nativeBridge is active, or view_file for a single staged
    // meeting audio file) and opt out of the built-in tools and prompt sections (excludeDefaultComponents, agy 1.2.1+).
    const tools = [
      'finish',
      ...(stagedAudioPath ? ['view_file'] : []),
      ...(bridgeConfig ? ['mcp:step_host:step_host'] : []),
      ...(imageConfig ? [`mcp:${IMAGE_SERVER}:${IMAGE_TOOL}`] : []),
    ];
    const servers = [...(bridgeConfig ? ['step_host'] : []), ...(imageConfig ? [IMAGE_SERVER] : [])];
    const toolsHeader = `[${tools.join(', ')}]`;
    const mcpHeader = `[${servers.join(', ')}]`;
    await writeFile(
      agent,
      `---\nname: step-draft\ndescription: STeP governed text generation\ntools: ${toolsHeader}\nexcludeDefaultComponents: true\nmainAgent: true\nsubagent: false\ncommandExecutionPolicy: off\nmcpServers: ${mcpHeader}\nskills: []\nplugins: []\n---\n` +
        (context.system || 'Answer the supplied request as a text-only assistant. Do not use tools.'),
      { mode: 0o600 },
    );
    await shareSignIn(home, profile.home, profile.platform);
  } catch (error) {
    await close().catch(() => {});
    throw error;
  }
  const env: NodeJS.ProcessEnv = {
    PATH: context.env.PATH,
    SystemRoot: context.env.SystemRoot,
    WINDIR: context.env.WINDIR,
    TEMP: context.env.TEMP,
    TMP: context.env.TMP,
    HOME: home,
    USERPROFILE: home,
    APPDATA: home,
    LOCALAPPDATA: home,
    // The pinned CLI contains this update switch; STeP never runs its update command.
    AGY_CLI_DISABLE_AUTO_UPDATE: '1',
  };
  return {
    cwd,
    env,
    bridge,
    /** Set only when the governed bridge runs: the one file a tool step may name (agy itself refuses the read). */
    schemaFile: bridge ? stepHostSchemaFile(home) : undefined,
    /** Set only when pictures are attached: the steps that let the model view them (see imageStep). */
    images: context.images?.length
      ? { schemaFile: imageSchemaFile(home), media: (conversation: string) => mediaStepsDir(home, conversation) }
      : undefined,
    /** Set only for meeting audio transcription: the single staged audio file the model may read. */
    audioFile: stagedAudioPath,
    /** The permission mode agy must report in init. */
    permission: antigravityToolPermission(Boolean(bridge), Boolean(context.images?.length), Boolean(stagedAudioPath)),
    close,
  };
}

/** One native process, no shell, bounded output and lifetime, with process-tree termination. */
export function runAntigravity(
  executable: string,
  args: string[],
  context: Pick<ProviderContext, 'cwd' | 'env'>,
  options: {
    signal?: AbortSignal;
    timeoutMs?: number;
    holdInput?: boolean;
    /** Keep stdin open after each message, for a stream-json conversation that runs one turn per message. */
    keepInput?: boolean;
    /** Receives handles to close stdin (ends a kept conversation) or stop the process tree with an error. */
    control?: (handles: { end: () => void; stop: (error: Error) => void; send: (message: unknown) => void }) => void;
    line?: (line: string, send: (message: unknown) => void) => void;
  } = {},
): Promise<{ output: string; tail: string[] }> {
  if (!executable) return Promise.reject(new Error('ANTIGRAVITY_RUNTIME_REQUIRED'));
  if (options.signal?.aborted) return Promise.reject(new Error('CANCELLED'));
  const script = /\.[cm]?js$/i.test(executable);
  return new Promise((resolveRun, reject) => {
    const child = spawn(script ? process.execPath : executable, script ? [executable, ...args] : args, {
      cwd: context.cwd,
      env: { ...context.env, ...(script ? { ELECTRON_RUN_AS_NODE: '1' } : {}) },
      stdio: 'pipe',
      shell: false,
      windowsHide: true,
      detached: process.platform !== 'win32',
    });
    let failed: Error | undefined;
    let settled = false;
    let stopping: Promise<void> | undefined;
    let shutdown: NodeJS.Timeout | undefined;
    let output = '';
    let pending = '';
    const tail: string[] = [];
    const decoder = new StringDecoder('utf8');
    const remember = (value: string) => {
      const clean = scrub(value);
      if (clean) tail.push(clean);
      if (tail.length > 8) tail.shift();
    };
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(shutdown);
      options.signal?.removeEventListener('abort', abort);
      if (error) {
        const detail: unknown = (error as any).detail;
        const stages = Array.isArray(detail)
          ? detail.filter(line => typeof line === 'string' && /^Antigravity protocol: [a-z-]+$/.test(line))
          : [];
        reject(Object.assign(error, { detail: [...tail, ...stages].slice(-8) }));
      } else resolveRun({ output, tail });
    };
    const fail = (error: Error) => {
      if (failed || settled) return;
      failed = error;
      if (child.pid && child.exitCode === null && child.signalCode === null) {
        if (process.platform === 'win32') {
          stopping = new Promise<void>(done => {
            const kill = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {
              windowsHide: true,
              shell: false,
              stdio: 'ignore',
            });
            kill.once('error', () => {
              child.kill();
              done();
            });
            kill.once('close', code => {
              if (code && child.exitCode === null) child.kill();
              done();
            });
          });
        } else {
          try {
            process.kill(-child.pid, 'SIGKILL');
          } catch {
            child.kill();
          }
        }
      }
      shutdown = setTimeout(() => finish(Object.assign(new Error('RUNTIME_SHUTDOWN_TIMEOUT'), { shutdownIncomplete: true })), 5000);
    };
    const send = (message: unknown) => {
      if (failed || settled || child.stdin.destroyed || child.stdin.writableEnded) throw new Error('RUNTIME_EXITED');
      if (options.keepInput) child.stdin.write(JSON.stringify(message) + '\n');
      else child.stdin.end(JSON.stringify(message) + '\n');
    };
    const line = (value: string) => {
      if (failed) return;
      try {
        options.line?.(value, send);
      } catch (error) {
        fail(error instanceof Error ? error : invalidStream('callback'));
      }
    };
    const abort = () => fail(new Error('CANCELLED'));
    const timer = setTimeout(() => fail(new Error('PROVIDER_TIMEOUT')), options.timeoutMs ?? 600_000);
    options.signal?.addEventListener('abort', abort, { once: true });
    child.stdout.on('data', chunk => {
      if (failed) return;
      const text = decoder.write(chunk);
      // A kept conversation reads its output line by line only; its whole lifetime is not held in memory.
      if (!options.keepInput) output += text;
      if (output.length > LIMIT || pending.length > LIMIT) return fail(new Error('PROVIDER_OUTPUT_LIMIT'));
      pending += text;
      let end: number;
      while ((end = pending.indexOf('\n')) >= 0) {
        const value = pending.slice(0, end).replace(/\r$/, '');
        pending = pending.slice(end + 1);
        if (value.trim()) line(value);
      }
    });
    child.stderr.on('data', chunk => {
      for (const value of String(chunk).split(/\r?\n/)) remember(value);
    });
    child.stdin.on('error', () => fail(new Error('RUNTIME_EXITED')));
    child.once('error', () => fail(new Error('ANTIGRAVITY_RUNTIME_REQUIRED')));
    child.once('close', async code => {
      if (!failed) {
        pending += decoder.end();
        if (pending.trim()) line(pending);
      }
      await stopping;
      finish(failed || (code !== 0 ? new Error(explainRuntimeFailure(tail) || 'RUNTIME_EXITED') : undefined));
    });
    if (!options.holdInput) child.stdin.end();
    options.control?.({
      end: () => {
        if (!child.stdin.destroyed && !child.stdin.writableEnded) child.stdin.end();
      },
      stop: fail,
      send,
    });
    if (options.signal?.aborted) abort();
  });
}

// The runtime reports its real working folder, which can differ from ours by an OS link (macOS /var → /private/var).
const canonical = (path: string) => {
  try {
    return realpathSync.native(path);
  } catch {
    return resolve(path);
  }
};
const samePath = (a: string, b: string) =>
  process.platform === 'win32' ? canonical(a).toLowerCase() === canonical(b).toLowerCase() : canonical(a) === canonical(b);

export function antigravityUsage(value: any): TokenCount | undefined {
  if (value === undefined) return undefined;
  const {
    input_tokens: input,
    output_tokens: output,
    total_tokens: total,
    thinking_tokens: thinking,
    cache_read_tokens: cached,
  } = value || {};
  if (![input, output, total].every(n => Number.isSafeInteger(n) && n >= 0) || total < input + output) throw invalidStream('usage');
  const extra = (n: unknown) => {
    if (n === undefined || n === null) return 0;
    if (!Number.isSafeInteger(n) || (n as number) < 0) throw invalidStream('usage-extra');
    return n as number;
  };
  // agy 1.2.x reports thinking and prompt-cache reads apart from input and output. Thinking counts against the plan like
  // output (as Gemini's own thoughtsTokenCount does), and cache reads are a part of the input, as for every other runtime.
  const reasoning = extra(thinking),
    reads = extra(cached);
  const fullInput = reads > input ? input + reads : input,
    fullOutput = output + reasoning;
  return {
    input: fullInput,
    output: fullOutput,
    total: Math.max(total, fullInput + fullOutput),
    ...(reads ? { cachedInput: reads } : {}),
  };
}

/** One agy process kept open across the tool turns of a run: stream-json runs one turn per message on one conversation. */
type AgyConversation = {
  home: Awaited<ReturnType<typeof antigravityHome>>;
  identity: string;
  /** The whole prompt the conversation already holds; a later turn sends only what follows it. */
  sent: string;
  /** Turns answered on this process. */
  turns: number;
  conversation: string;
  /** The last usage the CLI reported, for when it reports conversation totals. */
  usage?: TokenCount;
  handles?: { end: () => void; stop: (error: Error) => void; send: (message: unknown) => void };
  /** Receives the stream events of the turn in progress. */
  handler?: (event: any, send: (message: unknown) => void) => void;
  /** Told when the process ends while a turn waits. */
  onExit?: (error: Error) => void;
  exited: boolean;
  /** Settles once the process has stopped and its isolated home is removed (or kept when shutdown was uncertain). */
  done: Promise<void>;
};

const resettable = (error: unknown) =>
  error instanceof Error && ['RUNTIME_EXITED', 'PROVIDER_STREAM_INVALID', 'PROVIDER_SESSION_INVALID'].includes(error.message);

function parseEvent(line: string) {
  let event: any;
  try {
    event = JSON.parse(line);
  } catch {
    throw invalidStream('json');
  }
  if (!event || typeof event !== 'object' || Array.isArray(event)) throw invalidStream('event-shape');
  return event;
}

/** The isolated settings and agent must be the ones agy loaded before any request text is written. */
function checkInit(event: any, cwd: string, connection: Connection, permission: string) {
  const init = event.init;
  if (!init || typeof init.cwd !== 'string' || !samePath(init.cwd, cwd) || init.agent !== AGENT || init.permission_mode !== permission)
    throw new Error('ANTIGRAVITY_POLICY_UNCONFIRMED');
  if (init.model !== undefined && init.model !== connection.model) throw new Error('MODEL_NOT_AVAILABLE');
  // The CLI lists its built-in tools in init whatever the agent declares (live-tested 2026-10-05), so the
  // listing is a catalog, not permission. The expected mode, confirmed above, proves the isolated settings that deny
  // every native action were loaded; the workspace is an empty temporary folder; and the first tool step
  // stops the process. The owner accepted relying on these instead of an empty catalog.
  if (!Array.isArray(init.tools)) throw new Error('ANTIGRAVITY_POLICY_UNCONFIRMED');
  if (typeof event.conversation_id !== 'string' || !event.conversation_id || event.conversation_id.length > 128)
    throw invalidStream('init-conversation');
  return event.conversation_id as string;
}

/** A tool step's arguments: agy 1.3.2 reports them as `tool_info.parameters`; JSON text is parsed. */
function stepArguments(step: any): unknown {
  const value = step.tool_info?.parameters ?? step.tool_call?.args ?? step.tool_call?.arguments ?? step.tool_call?.parameters;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

/**
 * The only tool steps a governed-bridge run lets pass. agy 1.3.2 offers every MCP tool through its generic
 * `call_mcp_tool`, so that step must name the step_host server and tool. Before calling it the model may first
 * `view_file` agy's own on-demand schema file; `read_file(*)` stays denied, so agy refuses that read itself (checked on a
 * signed-in device, 2026-10-31) and the model goes on to `call_mcp_tool`. Any other step stops the run.
 */
export function governedBridgeStep(step: any, schemaFile: string): boolean {
  const name = step.tool_name ?? step.tool_call?.name ?? step.tool_info?.name;
  const args: any = stepArguments(step);
  if (name === 'call_mcp_tool')
    return Boolean(args) && typeof args === 'object' && args.ServerName === 'step_host' && args.ToolName === 'step_host';
  if (name === 'view_file') {
    if (!args || typeof args !== 'object' || Array.isArray(args)) return false;
    const entries = Object.entries(args);
    return (
      entries.length === 1 &&
      entries[0][0] === 'AbsolutePath' &&
      typeof entries[0][1] === 'string' &&
      samePath(resolve(entries[0][1]), schemaFile)
    );
  }
  return isGovernedBridgeTool(name) && name !== 'call_mcp_tool';
}

/** What a run with attached pictures may do besides answering: the image tool, its schema file and its saved media. */
export type ImageSteps = { schemaFile: string; media: (conversation: string) => string };

/**
 * The tool steps that let the model see the attached pictures (agy 1.3.2 on a signed-in device, 2026-10-31): an optional
 * view_file of agy's schema file for the image tool, `call_mcp_tool` naming the image server and tool, then view_file
 * of the media file agy saved for that result in this conversation's folder. Any other step stops the run.
 */
export function imageStep(step: any, images: ImageSteps, conversation: string): boolean {
  const name = step.tool_name ?? step.tool_call?.name ?? step.tool_info?.name;
  const args: any = stepArguments(step);
  if (name === 'call_mcp_tool')
    return Boolean(args) && typeof args === 'object' && args.ServerName === IMAGE_SERVER && args.ToolName === IMAGE_TOOL;
  if (name !== 'view_file' || !args || typeof args !== 'object' || Array.isArray(args)) return false;
  const entries = Object.entries(args);
  if (entries.length !== 1 || entries[0][0] !== 'AbsolutePath' || typeof entries[0][1] !== 'string') return false;
  const path = resolve(entries[0][1]);
  if (samePath(path, images.schemaFile)) return true;
  if (!conversation || !/^[\w-]{1,100}$/.test(conversation)) return false;
  const inside = relative(resolve(images.media(conversation)), path);
  return /^\d{1,6}[\\/]media_\d{1,3}\.(?:png|jpe?g|webp|gif)$/i.test(inside);
}

/**
 * The only tool step a meeting-audio transcription run lets pass: `view_file` (agy 1.2–1.3) or `read_file` (agy 1.5+)
 * pointing at the exact single staged audio file inside the throwaway workspace. Every other tool, argument, or path
 * immediately terminates the agy process tree (`TOOL_DENIED`).
 */
export function audioStep(step: any, audioFile: string): boolean {
  const name = step.tool_name ?? step.tool_call?.name ?? step.tool_info?.name;
  if (name !== 'view_file' && name !== 'read_file') return false;
  const args: any = stepArguments(step);
  if (!args || typeof args !== 'object' || Array.isArray(args)) return false;
  const entries = Object.entries(args);
  if (entries.length !== 1) return false;
  const [key, value] = entries[0];
  if ((key !== 'AbsolutePath' && key !== 'Path') || typeof value !== 'string' || !value.trim()) return false;
  return samePath(resolve(value), audioFile);
}

/** Strip any leading empty-object artifact agy may emit when `finish` accompanies a plain-text transcript. */
export function cleanAntigravityAudioTranscript(raw: string): string {
  return raw.replace(/^\s*\{\}\s*\r?\n/, '').trim();
}

/**
 * Follows one turn's step updates and result. Text is passed on as it arrives; the returned answer is the validated final
 * response. `turns` is how many turns the process answered before this one: a later turn may report either its own
 * number of turns or the conversation's.
 */
function turnReader(
  conversation: () => string,
  turns: number,
  emit: (text: string) => void,
  onUsage: (count: TokenCount, cumulative: boolean) => void,
  discard?: (chars: number) => void,
  /** The isolated home's step_host schema file when the governed bridge runs; no tool step is allowed without it. */
  bridgeSchema?: string,
  /** Set when pictures are attached: the steps that view them pass too. */
  images?: ImageSteps,
  /** Set only for meeting audio transcription: the single staged audio file that view_file/read_file may open. */
  audioFile?: string,
) {
  const allowGovernedBridge = Boolean(bridgeSchema);
  const toolTurns = allowGovernedBridge || Boolean(images) || Boolean(audioFile);
  let text = '';
  let result: any;
  return {
    get result() {
      return result;
    },
    read(event: any) {
      if (event.event === 'step_update') {
        const step = event.step_update;
        if (!conversation() || result || !step || step.conversation_id !== conversation()) throw invalidStream('step-conversation');
        if (step.step_type === 'tool' || step.tool_name !== undefined || step.tool_call !== undefined) {
          if (bridgeSchema && governedBridgeStep(step, bridgeSchema)) return undefined;
          if (images && imageStep(step, images, conversation())) return undefined;
          if (audioFile && audioStep(step, audioFile)) return undefined;
          throw new Error('TOOL_DENIED');
        }
        if (step.step_type === 'agent_response' && step.text_delta !== undefined) {
          if (typeof step.text_delta !== 'string') throw invalidStream('step-text');
          text += step.text_delta;
          if (text.length > LIMIT) throw new Error('PROVIDER_OUTPUT_LIMIT');
          // A consumer that cannot retract provisional text receives only the validated final response.
          if (discard) emit(step.text_delta);
        }
        return undefined;
      }
      if (event.event !== 'result' || result) throw invalidStream('event-order');
      result = event.result;
      if (!result || typeof result.status !== 'string') throw invalidStream('result-shape');
      const count = antigravityUsage(result.usage);
      if (count) onUsage(count, turns > 0 && (result.num_turns === turns + 1 || (toolTurns && result.num_turns > turns)));
      // Authentication failures may be emitted before init; never copy their raw message.
      if (result.status !== 'SUCCESS') {
        const reason = typeof result.error === 'string' ? scrub(result.error) : '';
        throw new Error(
          explainRuntimeFailure([reason]) ||
            (['CANCELED', 'INTERRUPTED'].includes(result.status) ? 'CANCELLED' : 'PROVIDER_REQUEST_FAILED'),
        );
      }
      const validTurns = toolTurns
        ? Number.isSafeInteger(result.num_turns) && result.num_turns >= 1
        : result.num_turns === 1 || (turns > 0 && result.num_turns === turns + 1);
      if (!conversation() || result.conversation_id !== conversation() || !validTurns || typeof result.response !== 'string')
        throw invalidStream('result-metadata');
      if (result.response.length > LIMIT) throw new Error('PROVIDER_OUTPUT_LIMIT');
      if (!result.response.trim()) throw new Error('EMPTY_RESULT');
      // The terminal response is the current turn's canonical answer. Reconcile a revised response before the
      // host parses any step-tool request; provisional text is never an executable tool result.
      const revised = !result.response.startsWith(text);
      if (discard && revised && text) discard(text.length);
      const remaining = discard && !revised ? result.response.slice(text.length) : result.response;
      if (remaining) emit(remaining);
      return result.response as string;
    },
  };
}

type AgySpare = {
  held: AgyConversation;
  key: string;
  timer: ReturnType<typeof setTimeout>;
};
const agySpares = new Map<string, AgySpare>();
const AGY_SPARE_IDLE_MS = 5 * 60_000;

export const antigravitySpareCount = (connectionId: string) => (agySpares.has(connectionId) ? 1 : 0);

export async function closeAntigravitySpares(connectionId?: string) {
  const closing: Promise<void>[] = [];
  for (const [id, spare] of [...agySpares]) {
    if (connectionId && id !== connectionId) continue;
    agySpares.delete(id);
    clearTimeout(spare.timer);
    spare.held.handles?.end();
    const stop = setTimeout(() => spare.held.handles?.stop(new Error('CANCELLED')), 2000);
    (stop as any).unref?.();
    closing.push(
      spare.held.done.finally(() => {
        clearTimeout(stop);
      }),
    );
  }
  await Promise.allSettled(closing);
}

function takeAntigravitySpare(connectionId: string, key: string): AgyConversation | undefined {
  const spare = agySpares.get(connectionId);
  if (!spare) return undefined;
  if (spare.key !== key || spare.held.exited || !spare.held.conversation) {
    void closeAntigravitySpares(connectionId);
    return undefined;
  }
  agySpares.delete(connectionId);
  clearTimeout(spare.timer);
  return spare.held;
}

/**
 * Prewarms one isolated `agy` process past its `init` handshake so the next conversation turn can write to stdin immediately
 * without waiting for process startup or initialization. Idle spares are reaped after 5 minutes.
 */
export async function prewarmAntigravity(connection: Connection, context: ProviderContext): Promise<boolean> {
  if (
    connection.provider !== 'antigravity' ||
    connection.mode !== 'subscription' ||
    !connection.executable ||
    !/^gemini-[\w.-]{1,93}$/.test(connection.model)
  )
    return false;
  await closeAntigravitySpares(connection.id);
  const transportRules = context.nativeBridge ? NATIVE_BRIDGE_RULES : TEXT_TRANSPORT_RULES;
  const fullContext: ProviderContext = {
    ...context,
    system: [context.system || '', transportRules].join('\n\n'),
  };
  const key = providerSessionKey(connection, fullContext);
  const home = await antigravityHome(fullContext);
  try {
    await checkAntigravity(connection.executable, home, context.signal, antigravityNeeds(fullContext));
  } catch {
    await home.close().catch(() => {});
    return false;
  }
  const held: AgyConversation = { home, identity: key, sent: '', turns: 0, conversation: '', exited: false, done: Promise.resolve() };
  let initReady!: (ok: boolean) => void;
  const initialized = new Promise<boolean>(resolve => {
    initReady = resolve;
  });
  const args = [
    '--agent',
    AGENT,
    '--disable-slash-commands',
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--print-timeout',
    '9m',
    ...(connection.model ? ['--model', connection.model] : []),
    ...effortArgs(connection.model, context.effort),
  ];
  const running = runAntigravity(connection.executable, args, home, {
    timeoutMs: 60 * 60_000,
    holdInput: true,
    keepInput: true,
    control: handles => (held.handles = handles),
    line: (line, send) => {
      const event = parseEvent(line);
      if (!held.conversation && event.event === 'init') {
        held.conversation = checkInit(event, home.cwd, connection, home.permission);
        initReady(true);
        return;
      }
      if (!held.handler) throw invalidStream('idle-event');
      held.handler(event, send);
    },
  });
  held.done = running
    .then(
      async () => {
        held.exited = true;
        initReady(false);
        held.onExit?.(new Error('RUNTIME_EXITED'));
        await home.close();
      },
      async error => {
        held.exited = true;
        initReady(false);
        held.onExit?.(error instanceof Error ? error : new Error('RUNTIME_EXITED'));
        if (!(error as any)?.shutdownIncomplete) await home.close();
      },
    )
    .catch(() => {});
  const ok = await initialized;
  if (!ok || held.exited) {
    held.handles?.stop(new Error('CANCELLED'));
    await held.done;
    return false;
  }
  const timer = setTimeout(() => {
    if (agySpares.get(connection.id)?.held === held) void closeAntigravitySpares(connection.id);
  }, AGY_SPARE_IDLE_MS);
  (timer as any).unref?.();
  agySpares.set(connection.id, { held, key, timer });
  return true;
}

/**
 * Largest first message of an agy conversation, in estimated tokens of system + prompt. On 2026-11-18 the owner's
 * diagnostics showed agy keeping only about 45–47k Gemini tokens of a longer first message, without an error: the
 * newest request at its end never reached the model. Kept conversations send only the new message. The host estimate
 * runs 1.3–2× above Gemini's own count, so this stays under that cut; a longer first message is compacted first.
 */
export const ANTIGRAVITY_FIRST_MESSAGE_TOKENS = 56_000;
/**
 * agy's TrajectoryConversionConfig.MaxTokensPerUserInputStep is 64,000 with EstimateTokenCounter = ceil(utf8Bytes / 3.0),
 * silently truncating any single user message above 192,000 UTF-8 bytes. Keep a safety margin so English/JSON prompts
 * under 56k host tokens cannot be silently truncated either.
 */
export const ANTIGRAVITY_MAX_USER_INPUT_BYTES = 186_000;

/** Refuses a whole-prompt send agy would cut; the host's CONTEXT_LIMIT handling compacts the prompt and retries. */
const firstPromptBudget = (system: string | undefined) => Math.max(0, ANTIGRAVITY_FIRST_MESSAGE_TOKENS - tokens(system || ''));
function checkFirstMessage(system: string | undefined, prompt: string, prefix = '') {
  if (
    tokens((system || '') + prompt) > ANTIGRAVITY_FIRST_MESSAGE_TOKENS ||
    Buffer.byteLength(prompt, 'utf8') > ANTIGRAVITY_MAX_USER_INPUT_BYTES
  ) {
    throw new ProviderPromptLimitError(
      firstPromptBudget((system || '') + prefix),
      false,
      ANTIGRAVITY_MAX_USER_INPUT_BYTES - Buffer.byteLength(prefix, 'utf8'),
    );
  }
}

export class AntigravityAdapter implements ProviderAdapter {
  private conversations = new WeakMap<ProviderSession, AgyConversation>();
  /** Sessions in which a governed bridge call reached the host: their effects live only in that agy conversation. */
  private bridged = new WeakSet<ProviderSession>();
  constructor(private timeoutMs = 600_000) {}
  async run(text: string, connection: Connection, context: ProviderContext) {
    const deadline = Date.now() + this.timeoutMs;
    const timeout = AbortSignal.timeout(this.timeoutMs);
    const signal = AbortSignal.any([context.signal, timeout]);
    // A bridge call may already have had an effect (a file staged, a command run) that only the agy conversation knows
    // about. A text-only retry or a fresh conversation would start without it and could repeat it, so once a call has
    // reached the host in this run or session, neither happens.
    let called = false;
    const session = context.session;
    const executor = context.nativeBridge;
    const nativeBridge: GovernedBridgeExecutor | undefined = executor
      ? (request, bridgeSignal) => {
          called = true;
          if (session) this.bridged.add(session);
          return executor(request, bridgeSignal);
        }
      : undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      const useNativeBridge = attempt === 0 && Boolean(nativeBridge);
      const transportRules = useNativeBridge ? NATIVE_BRIDGE_RULES : TEXT_TRANSPORT_RULES;
      const attemptContext: ProviderContext = {
        ...context,
        signal,
        nativeBridge: useNativeBridge ? nativeBridge : undefined,
        system: [
          context.system || '',
          transportRules,
          // The one exception to the transport rules: the image tool and its saved media, governed by imageStep.
          ...(context.images?.length ? [IMAGE_RULES(context.images.length)] : []),
          ...(context.jsonSchema ? [jsonSchemaInstruction(context.jsonSchema)] : []),
          ...(attempt ? [TOOL_RECOVERY_RULES] : []),
        ].join('\n\n'),
      };
      // Text is shown as it arrives. An attempt that fails takes its text back first, so the recovery attempt
      // (or the error) never leaves a stopped attempt's prose or tool requests on screen next to the new one.
      let shown = 0;
      const emit = (delta: string) => {
        shown += delta.length;
        context.emit(delta);
      };
      const discard = (chars: number) => {
        shown -= chars;
        context.discard?.(chars);
      };
      let answer: string;
      try {
        context.onFullPromptBudget?.(firstPromptBudget(attemptContext.system));
        // The tool turns of a run continue on one process. A structured request, a request with pictures (their files
        // and image server live only in that request's isolated home) and the recovery attempt run alone.
        answer =
          attempt === 0 && context.session && !context.jsonSchema && !context.images?.length
            ? await this.conversationTurn(
                text,
                connection,
                { ...attemptContext, emit, discard: context.discard ? discard : undefined },
                deadline,
              )
            : await this.runOnce(text, connection, { ...attemptContext, session: undefined, emit }, deadline, attempt === 0);
        if (signal.aborted) throw new Error(context.signal.aborted ? 'CANCELLED' : 'PROVIDER_TIMEOUT');
      } catch (error) {
        if (shown) discard(shown);
        if (timeout.aborted && !context.signal.aborted && !(error as any)?.shutdownIncomplete) throw new Error('PROVIDER_TIMEOUT');
        // A failed attempt has stopped its process and deleted its isolated home first.
        // Never replay quota/auth failures, unconfirmed policy or uncertain shutdown.
        if (
          attempt === 0 &&
          !called &&
          !(session && this.bridged.has(session)) &&
          error instanceof Error &&
          (error.message === 'TOOL_DENIED' || (error.message === 'PROVIDER_STREAM_INVALID' && !(error as any).protocolRecoveryAttempted)) &&
          !signal.aborted &&
          !(error as any)?.shutdownIncomplete
        )
          continue;
        throw error;
      }
      return answer;
    }
    throw new Error('TOOL_DENIED');
  }

  private check(connection: Connection, context: ProviderContext) {
    if (context.signal.aborted) throw new Error('CANCELLED');
    if (connection.provider !== 'antigravity' || connection.mode !== 'subscription' || context.key) throw new Error('INVALID_CONNECTION');
    if (context.images?.length) checkImages(context.images);
    if (context.webSearch) throw new Error('WEB_SEARCH_UNAVAILABLE');
    if (!/^gemini-[\w.-]{1,93}$/.test(connection.model)) throw new Error('MODEL_NOT_AVAILABLE');
    if (context.effort && !ANTIGRAVITY_EFFORTS.includes(context.effort)) throw new Error('MODEL_EFFORT_UNAVAILABLE');
  }

  private args(connection: Connection, context: ProviderContext, extra: string[] = []) {
    return [
      '--agent',
      AGENT,
      '--disable-slash-commands',
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--print-timeout',
      '9m',
      ...(connection.model ? ['--model', connection.model] : []),
      ...effortArgs(connection.model, context.effort),
      ...extra,
    ];
  }

  /** One process, one message, stdin closed after it; success needs a validated result and exit 0. */
  private async runOnce(text: string, connection: Connection, context: ProviderContext, deadline: number, useSchema: boolean) {
    this.check(connection, context);
    const prefix = context.images?.length ? `${IMAGE_TURN_NOTE(context.images.length)}\n\n` : '';
    const prompt = prefix + text;
    checkFirstMessage(context.system, prompt, prefix);
    const home = await antigravityHome(context);
    let clean = true;
    let conversation = '';
    try {
      await checkAntigravity(connection.executable, home, context.signal, antigravityNeeds(context));
      const extra: string[] = [];
      // agy constrains the final result to this schema (`--json-schema`, 1.2.14+). The recovery attempt goes without it,
      // in case the CLI answers a schema through a tool step, which STeP stops.
      if (useSchema && context.jsonSchema) {
        const file = join(dirname(home.cwd), 'output-schema.json');
        await writeFile(file, JSON.stringify(strictJsonSchema(context.jsonSchema)), { mode: 0o600 });
        extra.push('--json-schema', file);
      }
      const reader = turnReader(
        () => conversation,
        0,
        context.discard ? context.emit : () => {},
        count => context.onUsage?.(count),
        context.discard,
        home.schemaFile,
        home.images,
      );
      let answer = '';
      await runAntigravity(connection.executable, this.args(connection, context, extra), home, {
        signal: context.signal,
        timeoutMs: Math.max(1, deadline - Date.now()),
        holdInput: true,
        line: (line, send) => {
          const event = parseEvent(line);
          if (event.event === 'init') {
            if (conversation) throw new Error('ANTIGRAVITY_POLICY_UNCONFIRMED');
            conversation = checkInit(event, home.cwd, connection, home.permission);
            send({ event: 'user', message: { content: prompt } });
            return;
          }
          answer = reader.read(event) ?? answer;
        },
      });
      if (!reader.result || reader.result.status !== 'SUCCESS' || !answer) throw new Error('PROVIDER_REQUEST_FAILED');
      if (!context.discard) context.emit(answer);
      return answer;
    } catch (error) {
      clean = !(error as any)?.shutdownIncomplete;
      throw error;
    } finally {
      if (clean) await home.close();
    }
  }

  /** A turn on the run's kept process: the first sends the whole prompt, later ones only the new tool results or follow-up delta. */
  private async conversationTurn(prompt: string, connection: Connection, context: ProviderContext, deadline: number) {
    this.check(connection, context);
    const session = context.session!;
    const identity = providerSessionKey(connection, context);
    const held = this.conversations.get(session);
    const reuse = Boolean(
      held && !held.exited && held.identity === identity && held.sent && (prompt.startsWith(held.sent) || Boolean(context.followUpDelta)),
    );
    // Why a kept conversation starts over and resends the whole prompt, for diagnostics (`resetReason`).
    const resetReason =
      held && !reuse ? (held.exited ? 'runtime-exited' : held.identity !== identity ? 'identity-changed' : 'prefix-changed') : undefined;
    // A new conversation gets the whole prompt in one message, which agy cuts when it is too long.
    if (!reuse) checkFirstMessage(context.system, prompt);
    if (held && !reuse) await session.closeAndWait();
    if (reuse) {
      let shown = 0;
      try {
        return await this.turn(
          held!,
          prompt,
          connection,
          {
            ...context,
            emit: delta => {
              shown += delta.length;
              context.emit(delta);
            },
          },
          deadline,
          Date.now(),
        );
      } catch (error) {
        // A process that ended or answered out of protocol between turns gets one fresh start with the whole prompt,
        // after its partial text is taken back.
        if (context.signal.aborted || !resettable(error) || this.bridged.has(session)) throw error;
        if (shown) context.discard?.(shown);
        await session.closeAndWait();
        checkFirstMessage(context.system, prompt);
        return this.turn(
          await this.open(session, identity, connection, context),
          prompt,
          connection,
          { ...context, followUpDelta: undefined },
          deadline,
          Date.now(),
          'session-invalid',
        ).catch(error => {
          // This run already used its fresh protocol retry; the outer transport must not replay it again.
          if (error instanceof Error) Object.assign(error, { protocolRecoveryAttempted: true });
          throw error;
        });
      }
    }
    const started = Date.now();
    const claimed = takeAntigravitySpare(connection.id, identity);
    const active = claimed ? this.bindConversation(session, claimed) : await this.open(session, identity, connection, context);
    return this.turn(active, prompt, connection, context, deadline, claimed ? Date.now() : started, resetReason);
  }

  private bindConversation(session: ProviderSession, held: AgyConversation) {
    this.conversations.set(session, held);
    session.onClose = async () => {
      this.conversations.delete(session);
      // Closing stdin ends the conversation; a process that does not exit soon is stopped.
      held.handles?.end();
      const stop = setTimeout(() => held.handles?.stop(new Error('CANCELLED')), 5000);
      await held.done;
      clearTimeout(stop);
    };
    return held;
  }

  private async open(session: ProviderSession, identity: string, connection: Connection, context: ProviderContext) {
    const home = await antigravityHome(context);
    try {
      await checkAntigravity(connection.executable, home, context.signal, antigravityNeeds(context));
    } catch (error) {
      if (!(error as any)?.shutdownIncomplete) await home.close();
      throw error;
    }
    const held: AgyConversation = { home, identity, sent: '', turns: 0, conversation: '', exited: false, done: Promise.resolve() };
    const running = runAntigravity(connection.executable, this.args(connection, context), home, {
      // The process lives for the whole run; each turn has its own deadline and cancellation below.
      timeoutMs: 60 * 60_000,
      holdInput: true,
      keepInput: true,
      control: handles => (held.handles = handles),
      line: (line, send) => {
        const event = parseEvent(line);
        if (!held.handler) throw invalidStream('idle-event');
        held.handler(event, send);
      },
    });
    held.done = running
      .then(
        async () => {
          held.exited = true;
          held.onExit?.(new Error('RUNTIME_EXITED'));
          await home.close();
        },
        async error => {
          held.exited = true;
          held.onExit?.(error instanceof Error ? error : new Error('RUNTIME_EXITED'));
          if (!(error as any)?.shutdownIncomplete) await home.close();
        },
      )
      // A home that cannot be removed is left behind; it must never leave a turn waiting forever.
      .catch(() => {});
    return this.bindConversation(session, held);
  }

  private turn(
    held: AgyConversation,
    prompt: string,
    connection: Connection,
    context: ProviderContext,
    deadline: number,
    started: number,
    resetReason?: string,
  ) {
    const fresh = !held.turns;
    const input = fresh ? prompt : context.followUpDelta || prompt.slice(held.sent.length);
    if (!fresh && Buffer.byteLength(input, 'utf8') > ANTIGRAVITY_MAX_USER_INPUT_BYTES) {
      // Compaction can restart the conversation, so don't replay a turn after a native bridge call reached the host.
      const allowRecovery = !context.session || !this.bridged.has(context.session);
      throw new ProviderPromptLimitError(firstPromptBudget(context.system), false, ANTIGRAVITY_MAX_USER_INPUT_BYTES, allowRecovery);
    }
    context.onTransport?.({
      mode: fresh ? 'full' : 'delta',
      sentChars: input.length,
      startupMs: fresh ? Date.now() - started : 0,
      ...(resetReason ? { resetReason } : {}),
    });
    return new Promise<string>((resolve, reject) => {
      let settled = false;
      const finish = (error?: Error, answer?: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        context.signal.removeEventListener('abort', abort);
        held.handler = undefined;
        held.onExit = undefined;
        if (error) {
          // Wait until the process has stopped and its home is removed, as a one-shot run does.
          held.handles?.stop(error);
          held.done.then(() => reject(error));
        } else resolve(answer!);
      };
      const timer = setTimeout(() => finish(new Error('PROVIDER_TIMEOUT')), Math.max(1, deadline - Date.now()));
      const abort = () => finish(new Error('CANCELLED'));
      context.signal.addEventListener('abort', abort, { once: true });
      held.onExit = error =>
        finish(error.message === 'RUNTIME_EXITED' || error.message === 'CANCELLED' ? new Error('RUNTIME_EXITED') : error);
      const reader = turnReader(
        () => held.conversation,
        held.turns,
        context.emit,
        (count, cumulative) => {
          // When agy reports conversation totals, this turn's part is the growth since the last report.
          const turnCount = cumulative && held.usage ? combineUsage(count, held.usage, 'delta') : count;
          held.usage = count;
          context.onUsage?.(turnCount);
        },
        context.discard,
        held.home.schemaFile,
      );
      const ask = (send: (message: unknown) => void) => send({ event: 'user', message: { content: input } });
      held.handler = (event, send) => {
        if (event.event === 'init') {
          const id = checkInit(event, held.home.cwd, connection, held.home.permission);
          // A later turn may announce the same conversation again; a different one is not this conversation.
          if (held.conversation) {
            if (id !== held.conversation) throw new Error('PROVIDER_SESSION_INVALID');
            return;
          }
          held.conversation = id;
          ask(send);
          return;
        }
        const answer = reader.read(event);
        if (answer !== undefined) {
          held.turns++;
          held.sent = prompt;
          finish(undefined, answer);
        }
      };
      if (context.signal.aborted) return abort();
      if (held.exited) return finish(new Error('RUNTIME_EXITED'));
      // A process that already started its conversation waits for the next message on stdin; a new one asks after init.
      if (held.conversation) {
        try {
          if (!held.handles) throw new Error('RUNTIME_EXITED');
          ask(held.handles.send);
        } catch (error) {
          finish(error instanceof Error ? error : new Error('RUNTIME_EXITED'));
        }
      }
    });
  }
}

// Executables that already answered as 1.2.14+, keyed by path with the file's size and change time, so replacing or
// updating the binary checks it again. Without this every message started one extra agy process just for --version.
// A text-only version (see ANTIGRAVITY_TEXT_FROM) is kept as `<stamp>#text`.
const checked = new Map<string, string>();
const TEXT_ONLY = '#text';
function fileStamp(executable: string) {
  try {
    const info = statSync(executable);
    return `${info.size}:${info.mtimeMs}:${info.ctimeMs}`;
  } catch {
    return '';
  }
}

/** Whether this exact file (same size and change time) already passed checkAntigravity as fully supported, without starting it. */
export function antigravityChecked(executable: string) {
  const stamp = fileStamp(executable);
  return Boolean(stamp) && checked.get(executable) === stamp;
}

/** agy major.minor from which STeP's isolated agent is not loaded (raise after a live check of a newer agy). */
export const ANTIGRAVITY_TESTED_BELOW = [1, 4] as const;
/**
 * agy major.minor from which plain text runs work again (1.5.10 on Windows, 2026-11-18,
 * `scripts/probe-antigravity-version.ts`): the plain agent loads in print and stream-json, init confirms `strict`, and
 * agy's own file read is refused. The step_host bridge and the image tool do not: 1.5 rejects an agent whose
 * `mcpServers` is a list of names ("unknown agent"), and with server objects no MCP tool name is in its registry. So
 * from this version a run that needs either is refused (`ANTIGRAVITY_FEATURE_UNTESTED`) and reconnecting installs the
 * pinned copy; 1.4.x stays refused. The init check and the stop on the first tool step still apply to every version.
 */
export const ANTIGRAVITY_TEXT_FROM = [1, 5] as const;
const atLeast = (major: number, minor: number, bound: readonly [number, number]) =>
  major > bound[0] || (major === bound[0] && minor >= bound[1]);
/** What a run needs from agy beyond plain text. */
export type AntigravityNeeds = { bridge?: boolean; images?: boolean };
const needsMcp = (needs?: AntigravityNeeds) => Boolean(needs?.bridge || needs?.images);
const antigravityNeeds = (context: Pick<ProviderContext, 'nativeBridge' | 'images'>): AntigravityNeeds => ({
  bridge: Boolean(context.nativeBridge),
  images: Boolean(context.images?.length),
});
export async function checkAntigravity(
  executable: string,
  context: Pick<ProviderContext, 'cwd' | 'env'>,
  signal?: AbortSignal,
  needs?: AntigravityNeeds,
): Promise<'full' | 'text'> {
  const stamp = fileStamp(executable);
  if (stamp && (checked.get(executable) === stamp || checked.get(executable) === stamp + TEXT_ONLY)) {
    if (signal?.aborted) throw new Error('CANCELLED');
    if (checked.get(executable) === stamp) return 'full';
    if (needsMcp(needs)) throw new Error('ANTIGRAVITY_FEATURE_UNTESTED');
    return 'text';
  }
  const { output } = await runAntigravity(executable, ['--version'], context, { timeoutMs: 10_000, signal });
  const version = /^\s*(\d+)\.(\d+)\.(\d+)\s*$/.exec(output);
  if (
    !version ||
    Number(version[1]) < 1 ||
    (Number(version[1]) === 1 && Number(version[2]) < 2) ||
    (Number(version[1]) === 1 && Number(version[2]) === 2 && Number(version[3]) < 14)
  )
    throw new Error('ANTIGRAVITY_UPDATE_REQUIRED');
  // agy 1.4 refuses STeP's isolated agent ("unknown agent \"step-draft\" (no custom agents are available)", seen with
  // 1.4.12 on Windows, 2026-10-31), so every request would fail before its first turn. 1.5+ loads the plain agent again
  // (ANTIGRAVITY_TEXT_FROM) but not the MCP tools. Reconnecting installs STeP's own pinned copy, which is used first.
  const major = Number(version[1]),
    minor = Number(version[2]);
  const textOnly = atLeast(major, minor, ANTIGRAVITY_TESTED_BELOW);
  if (textOnly && !atLeast(major, minor, ANTIGRAVITY_TEXT_FROM)) throw new Error('ANTIGRAVITY_VERSION_UNTESTED');
  if (stamp) checked.set(executable, stamp + (textOnly ? TEXT_ONLY : ''));
  if (textOnly && needsMcp(needs)) throw new Error('ANTIGRAVITY_FEATURE_UNTESTED');
  return textOnly ? 'text' : 'full';
}

/**
 * agy's own read-only `/usage` answer (print mode, agy 1.1.11+): one structured JSON payload with no agent turn, no
 * model request and no tokens. It runs in the same isolated home as a chat, so only the account agy is signed in to
 * is read; STeP never touches the OAuth token, the keyring or a local language server.
 */
export async function antigravityQuota(connection: Connection, context: Pick<ProviderContext, 'cwd' | 'env'>): Promise<unknown> {
  if (connection.provider !== 'antigravity' || connection.mode !== 'subscription') throw new Error('INVALID_CONNECTION');
  const home = await antigravityHome(context);
  let clean = true;
  try {
    await checkAntigravity(connection.executable, home);
    // The governed no-tool agent is named too, so even an agy that stopped answering `/usage` locally could not act.
    const { output } = await runAntigravity(
      connection.executable,
      ['--agent', AGENT, '--print', '/usage', '--output-format', 'json', '--print-timeout', '30s'],
      home,
      { timeoutMs: 30_000 },
    );
    if (output.length > 65_536) throw new Error('USAGE_RESPONSE_INVALID');
    const lines = output.split(/\r?\n/).filter(line => line.trim().startsWith('{'));
    for (const candidate of [output.trim(), ...lines.reverse()]) {
      try {
        const value = JSON.parse(candidate);
        if (value && typeof value === 'object' && !Array.isArray(value)) return value;
      } catch {
        /* Try the next candidate line. */
      }
    }
    throw new Error('USAGE_RESPONSE_INVALID');
  } catch (error) {
    clean = !(error as any)?.shutdownIncomplete;
    throw error;
  } finally {
    if (clean) await home.close();
  }
}

export async function antigravityModels(connection: Connection, context: Pick<ProviderContext, 'cwd' | 'env'>): Promise<ModelOption[]> {
  const home = await antigravityHome(context);
  let clean = true;
  try {
    await checkAntigravity(connection.executable, home);
    const { output } = await runAntigravity(connection.executable, ['models'], home, { timeoutMs: 30_000 });
    const seen = new Set<string>();
    return output.split(/\r?\n/).flatMap(line => {
      const match = /^(gemini-[\w.-]{1,93})\s+(.{1,100})$/.exec(line.trim());
      if (!match || seen.has(match[1]) || seen.size >= 100) return [];
      seen.add(match[1]);
      return [{ id: match[1], label: match[2].trim() }];
    });
  } catch (error) {
    clean = !(error as any)?.shutdownIncomplete;
    throw error;
  } finally {
    if (clean) await home.close();
  }
}

/**
 * Transcribe a validated meeting audio recording using the employee's signed-in Antigravity CLI (`agy`).
 * Runs in an isolated throwaway home containing ONLY `workspace/meeting.<ext>`, with native writes/commands/URLs/MCP
 * denied in settings and host-side `audioStep` verification stopping any tool call outside that single staged file.
 */
export async function transcribeAudioWithAntigravity(input: {
  executable: string;
  model: string;
  extension: string;
  bytes: Buffer;
  prompt: string;
  cwd: string;
  env: NodeJS.ProcessEnv;
  signal?: AbortSignal;
  timeoutMs?: number;
  onUsage?: (count: TokenCount) => void;
}): Promise<{ transcript: string; backendLabel: string; charCount: number }> {
  if (!input.executable) throw new Error('ANTIGRAVITY_RUNTIME_REQUIRED');
  if (!/^gemini-[\w.-]{1,93}$/.test(input.model)) throw new Error('MODEL_NOT_AVAILABLE');
  if (input.signal?.aborted) throw new Error('CANCELLED');

  const timeoutMs = input.timeoutMs ?? 240_000;
  const fakeConnection: Connection = {
    id: 'antigravity-audio',
    provider: 'antigravity',
    mode: 'subscription',
    model: input.model,
    executable: input.executable,
    ready: true,
    note: '',
  };

  const home = await antigravityHome({
    cwd: input.cwd,
    env: input.env,
    system: [
      input.prompt,
      'กติกาความปลอดภัยของเครื่องมือ: เรียก view_file เฉพาะไฟล์เสียงที่แนบไว้ในข้อความของผู้ใช้เท่านั้น ห้ามเรียกเครื่องมืออื่นและห้ามเปิดไฟล์อื่น ส่งออกเฉพาะบทถอดความตามที่ได้ยินจริงเท่านั้น',
    ].join('\n\n'),
    stagedAudio: { fileName: `meeting.${input.extension}`, bytes: input.bytes },
  });
  let clean = true;
  let conversation = '';
  try {
    await checkAntigravity(input.executable, home, input.signal);
    const reader = turnReader(
      () => conversation,
      0,
      () => {},
      count => input.onUsage?.(count),
      undefined,
      undefined,
      undefined,
      home.audioFile,
    );
    const userPrompt = `เปิดไฟล์เสียงประชุมที่ "${home.audioFile}" ด้วย view_file แล้วถอดความตามกติกา ส่งออกเฉพาะบทถอดความเท่านั้น`;
    let rawAnswer = '';
    await runAntigravity(
      input.executable,
      [
        '--agent',
        AGENT,
        '--disable-slash-commands',
        '--input-format',
        'stream-json',
        '--output-format',
        'stream-json',
        '--print-timeout',
        '5m',
        '--model',
        input.model,
      ],
      home,
      {
        signal: input.signal,
        timeoutMs,
        holdInput: true,
        line: (line, send) => {
          const event = parseEvent(line);
          if (event.event === 'init') {
            if (conversation) throw new Error('ANTIGRAVITY_POLICY_UNCONFIRMED');
            conversation = checkInit(event, home.cwd, fakeConnection, home.permission);
            send({ event: 'user', message: { content: userPrompt } });
            return;
          }
          rawAnswer = reader.read(event) ?? rawAnswer;
        },
      },
    );
    if (!reader.result || reader.result.status !== 'SUCCESS' || !rawAnswer) throw new Error('AUDIO_TRANSCRIPTION_FAILED');
    const transcript = cleanAntigravityAudioTranscript(rawAnswer).slice(0, 160_000);
    if (!transcript) throw new Error('AUDIO_TRANSCRIPTION_FAILED');
    return {
      transcript,
      backendLabel: `Antigravity (${input.model})`,
      charCount: transcript.length,
    };
  } catch (error) {
    clean = !(error as any)?.shutdownIncomplete;
    if (input.signal?.aborted) throw new Error('CANCELLED');
    throw error;
  } finally {
    if (clean) await home.close();
  }
}
