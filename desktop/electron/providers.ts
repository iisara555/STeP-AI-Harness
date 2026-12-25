import { providerSessionKey } from './provider-session-key';
import { ORGANIZATION_PRESET } from '../src/provider-presets';
import { compatibleRun } from '../../src/modules/providers/compatible.js';
import { providerUsage, type TokenCount } from '../../src/modules/providers/usage.js';
import { combineUsage } from './usage';
import { InputQueue } from './input-queue';
import { MAX_TOOL_TURNS } from './tool-loop';
import { GeminiApiAdapter } from './gemini-api';
import type { EffortLevel, Query, SDKUserMessage, SpareProcess } from '@anthropic-ai/claude-agent-sdk';
export type { TokenCount } from '../../src/modules/providers/usage.js';
import { CopilotAdapter, copilotModels } from './copilot';
import { randomUUID, createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Rpc } from './rpc';
import { explainRuntimeFailure, scrub } from './diagnostics';
import { claudeEnv } from './claude-auth';
import { anthropicEnv } from './anthropic-auth';
import { AntigravityAdapter, antigravityModels, prewarmAntigravity, antigravitySpareCount, closeAntigravitySpares } from './antigravity';
import type { GovernedBridgeExecutor } from './antigravity-mcp-bridge';
export { prewarmAntigravity, antigravitySpareCount, closeAntigravitySpares };
import { strictJsonSchema, jsonSchemaInstruction } from './json-schema';
import { ProviderPromptLimitError, tokens } from './compact';
import { lookupCatalogModel } from './model-catalog';

// A failure keeps its code when the runtime said why; the scrubbed tail travels as `detail`.
export function runtimeError(error: unknown, rpc: Rpc) {
  const tail = rpc.stderrTail(),
    code = explainRuntimeFailure(tail);
  const base = error instanceof Error ? error : new Error(String(error));
  return Object.assign(code && base.message !== 'CANCELLED' ? new Error(code) : base, {
    detail: tail.slice(-8),
    ...((base as any).retryAfterMs !== undefined ? { retryAfterMs: (base as any).retryAfterMs } : {}),
  });
}
import type { Connection, ModelOption, ModelPricing, RateLimitReading, VisionInput } from '../src/types';

export type ProviderContext = {
  images?: VisionInput[];
  /** Request a complete TOR without imposing the compatible transport's default output cap. */
  longFormTor?: boolean;
  /** Host-only receipt extraction: Gemini API image input, no CLI or explicit cache creation. */
  receiptOcr?: boolean;
  cwd: string;
  env: NodeJS.ProcessEnv;
  /** Loopback API override supplied only by the non-packaged synthetic test host. */
  geminiBaseUrl?: string;
  key?: string;
  effort?: string;
  /** Standing instructions for the runtime's system prompt; the prompt argument carries only the request sections. */
  system?: string;
  signal: AbortSignal;
  emit: (text: string) => void;
  /** Takes back the last `chars` characters passed to emit: a runtime calls it when a streamed attempt is discarded. */
  discard?: (chars: number) => void;
  onReasoning?: (text: string) => void;
  onUsage?: (usage: TokenCount) => void;
  /** Passive rate-limit telemetry extracted from provider HTTP response headers. */
  onRateLimits?: (readings: RateLimitReading[]) => void;
  /** Text prompt allowance after the adapter's own instructions, for a full send. */
  onFullPromptBudget?: (tokens: number) => void;
  onTransport?: (info: {
    mode: 'full' | 'delta';
    sentChars: number;
    startupMs?: number;
    resetReason?: string;
    cacheStatus?: 'created' | 'reused' | 'bypassed';
  }) => void;
  webSearch?: boolean;
  /**
   * The JSON shape the host will parse from the answer. ChatGPT (Codex) constrains the reply to it with outputSchema and
   * the Gemini API returns JSON only; others rely on the prompt. The host validates the reply either way.
   */
  jsonSchema?: Record<string, unknown>;
  onWebActivity?: (stage: 'search' | 'read' | 'complete' | 'failed') => void;
  /** Keeps the runtime conversation open between the tool turns of one run (see ProviderSession). */
  session?: ProviderSession;
  /** Native function definitions an OpenAI-compatible transport offers (policy nativeToolCalls); calls come back as step-tool text. */
  nativeTools?: readonly unknown[];
  /**
   * Native tool loop (OpenAI-compatible): each function call is answered during the provider turn with this callback's
   * text and sent back as a role:"tool" message; the reply after the last call is the answer (see native-tools.ts).
   */
  nativeToolCall?: (call: { name: string; arguments: string }, signal: AbortSignal) => Promise<string>;
  /** Model rounds the native tool loop may take before its last reply, which may not call tools. */
  nativeToolRounds?: number;
  /** Whether this call may run beside the calls next to it (reads only); absent = one at a time. */
  nativeToolParallel?: (call: { name: string; arguments: string }) => boolean;
  /** Asked after each round's tools: true = no more tools, the next reply is the answer. */
  nativeToolStop?: () => boolean;
  /** The host's context budget and how it counts text, for shortening older tool results. */
  nativeToolBudget?: { tokens: number; count: (text: string) => number };
  /** One reply of the native tool loop, for the run trace: sizes and times only. */
  onRound?: (round: { ms: number; ttftMs?: number; tools: number; usage?: TokenCount; code?: string }) => void;
  /** Optional governed local MCP bridge executor for native Antigravity tool turns. */
  nativeBridge?: GovernedBridgeExecutor;
  /** Optional incremental delta when continuing a warm multi-message conversation on the same ProviderSession. */
  followUpDelta?: string;
};
/**
 * One runtime conversation kept open across the tool turns of a step. The tool loop sends the whole prompt every turn,
 * each one the previous prompt plus new tool results; a runtime that holds a conversation (Codex app-server) then sends
 * only the new part on the same thread, instead of starting a process and a thread and resending everything per turn.
 */
export class ProviderSession {
  rpc?: Rpc;
  threadId = '';
  sent = '';
  system = '';
  model = '';
  identity = '';
  usage: TokenCount = { input: 0, output: 0, total: 0 };
  /** Runs when the conversation closes, after its runtime stops (for example, removing a per-run instructions file). */
  onClose?: () => void | Promise<void>;
  private cleanup: Promise<void> = Promise.resolve();
  close() {
    const rpc = this.rpc,
      onClose = this.onClose;
    this.rpc = undefined;
    this.onClose = undefined;
    this.threadId = '';
    this.sent = '';
    this.identity = '';
    this.usage = { input: 0, output: 0, total: 0 };
    const shutdown = (async () => {
      try {
        await rpc?.closeAndWait();
      } finally {
        await onClose?.();
      }
    })();
    this.cleanup = Promise.allSettled([this.cleanup, shutdown]).then(results => {
      const failed = results.find(result => result.status === 'rejected');
      if (failed?.status === 'rejected') throw failed.reason;
    });
    // Abort listeners call close() synchronously; closeAndWait() still observes shutdown failures.
    void this.cleanup.catch(() => {});
  }
  async closeAndWait() {
    this.close();
    await this.cleanup;
  }
}
export { providerSessionKey } from './provider-session-key';
const resettableSessionError = (error: unknown) =>
  error instanceof Error && ['RUNTIME_EXITED', 'PROVIDER_SESSION_INVALID'].includes(error.message);
/**
 * SDK conversations (Claude, Copilot) report a process that died between tool turns as a generic request failure.
 * Sign-in, quota, permission, model and size failures are not among these, so they never cost a second call.
 */
export const retainedSdkError = (error: unknown) =>
  resettableSessionError(error) ||
  (error instanceof Error && ['PROVIDER_REQUEST_FAILED', 'COPILOT_REQUEST_FAILED', 'PROVIDER_NETWORK'].includes(error.message));
/** One fresh-session recovery, with cumulative usage across both physical attempts. */
export async function recoverSessionTurn(
  context: ProviderContext,
  turn: (context: ProviderContext) => Promise<string>,
  continuing = Boolean(context.session?.rpc && !context.webSearch),
  resettable: (error: unknown) => boolean = resettableSessionError,
) {
  let observed: TokenCount = { input: 0, output: 0, total: 0 };
  let shown = 0;
  const attempt: ProviderContext = {
    ...context,
    emit: text => {
      shown += text.length;
      context.emit(text);
    },
    discard: context.discard
      ? count => {
          const removed = Math.min(count, shown);
          if (removed <= 0) return;
          shown -= removed;
          context.discard!(removed);
        }
      : undefined,
    onUsage: (usage: TokenCount) => {
      observed = combineUsage(observed, usage, 'max');
      context.onUsage?.(observed);
    },
  };
  try {
    return await turn(attempt);
  } catch (error) {
    // Authentication and quota failures go to the host without a second provider call.
    if (!continuing || context.signal.aborted || !resettable(error)) throw error;
    await context.session?.closeAndWait();
    attempt.discard?.(shown);
    const failed = observed;
    observed = { input: 0, output: 0, total: 0 };
    return turn({
      ...context,
      onUsage: usage => {
        observed = combineUsage(observed, usage, 'max');
        context.onUsage?.(combineUsage(failed, observed));
      },
      onTransport: info => context.onTransport?.({ ...info, resetReason: 'session-invalid' }),
    });
  }
}
export interface ProviderAdapter {
  run(prompt: string, connection: Connection, context: ProviderContext): Promise<string>;
}

// The Codex npm launcher respawns its native binary without windowsHide, which flashes a
// console window on Windows. Start the native binary directly when it is installed.
export function nativeCodex(executable: string) {
  if (process.platform !== 'win32' || !/[\\/]@openai[\\/]codex[\\/]bin[\\/]codex\.js$/i.test(executable)) return executable;
  const packageRoot = dirname(dirname(executable)),
    triple = process.arch === 'arm64' ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc';
  for (const vendor of [join(dirname(packageRoot), `codex-win32-${process.arch}`, 'vendor'), join(packageRoot, 'vendor')]) {
    const binary = join(vendor, triple, 'bin', 'codex.exe');
    if (existsSync(binary)) return binary;
  }
  return executable;
}

export function createRpc(connection: Connection, context: Pick<ProviderContext, 'cwd' | 'env' | 'key'>) {
  if (!connection.executable) throw new Error('RUNTIME_UNAVAILABLE');
  const args = connection.provider === 'openai' ? ['app-server'] : ['--acp'];
  const executable = connection.provider === 'openai' ? nativeCodex(connection.executable) : connection.executable;
  // JS CLI entrypoints run through the bundled Electron Node runtime; never a shell.
  const script = /\.[cm]?js$/i.test(executable);
  const env: NodeJS.ProcessEnv = { ...context.env, ...(script ? { ELECTRON_RUN_AS_NODE: '1' } : {}) };
  if (executable !== connection.executable) env.CODEX_MANAGED_PACKAGE_ROOT = dirname(dirname(connection.executable));
  if (connection.provider === 'gemini') {
    if (context.key) env.GEMINI_API_KEY = context.key;
    env.GEMINI_DEFAULT_AUTH_TYPE = connection.mode === 'api' ? 'gemini-api-key' : 'oauth-personal';
    // ACP is already host-controlled; bypass workspace trust UI that cannot be
    // answered through the JSON-RPC stream. Browser OAuth itself remains enabled.
    env.GEMINI_CLI_TRUST_WORKSPACE = 'true';
    delete env.NO_BROWSER;
  }
  return new Rpc(script ? process.execPath : executable, script ? [executable, ...args] : args, { cwd: context.cwd, env });
}

export async function initialize(rpc: Rpc, provider: string) {
  if (provider === 'openai') {
    const result = await rpc.request('initialize', { clientInfo: { name: 'step-desktop', version: '0.1.0' }, capabilities: {} });
    rpc.notify('initialized');
    return result;
  }
  return rpc.request('initialize', {
    protocolVersion: 1,
    clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
    clientInfo: { name: 'step-desktop', version: '0.1.0' },
  });
}

type DirectConversation = {
  identity: string;
  sent: string;
  messages: { role: 'user' | 'assistant'; content: string }[];
};

const DIRECT_ERROR_MAP: Record<string, string> = {
  PROVIDER_NETWORK_FAILED: 'PROVIDER_NETWORK',
  PROVIDER_RATE_LIMIT: 'PROVIDER_BUSY',
  PROVIDER_UNAVAILABLE: 'PROVIDER_BUSY',
  PROVIDER_AUTH_FAILED: 'LOGIN_REQUIRED',
};

/** Direct HTTP SSE transport for official OpenAI/Anthropic API keys (zero CLI/SDK subprocess overhead + live rate-limit headers). */
async function runDirectHttpApi(
  prompt: string,
  connection: Connection,
  context: ProviderContext,
  options: {
    baseUrl: string;
    protocol: 'openai' | 'anthropic';
    defaultModel: string;
    promptCaching?: 'off' | 'anthropic-ephemeral';
    fetcher: typeof fetch;
    conversations: WeakMap<ProviderSession, DirectConversation>;
  },
): Promise<string> {
  if (prompt.length > MAX_COMPATIBLE_PROMPT_CHARS) {
    const maxPromptTokens = Math.max(1, Math.floor((tokens(prompt) * SAFE_COMPATIBLE_PROMPT_CHARS) / prompt.length));
    throw new ProviderPromptLimitError(maxPromptTokens, true);
  }
  const model = connection.model && connection.model !== 'default' ? connection.model : options.defaultModel;
  const system = context.jsonSchema
    ? [context.system, jsonSchemaInstruction(context.jsonSchema)].filter(Boolean).join('\n\n')
    : context.system;
  const session = !context.images?.length ? context.session : undefined;
  const identity = providerSessionKey({ ...connection, model }, context);
  let conv = session ? options.conversations.get(session) : undefined;
  const reuse = Boolean(
    conv && conv.identity === identity && conv.sent && prompt.startsWith(conv.sent) && prompt.length > conv.sent.length,
  );
  if (session && !reuse && conv) {
    options.conversations.delete(session);
    conv = undefined;
  }
  const turnPrompt = reuse ? prompt.slice(conv!.sent.length) : prompt;
  context.onTransport?.({
    mode: reuse ? 'delta' : 'full',
    sentChars: turnPrompt.length,
    startupMs: 0,
    ...(options.promptCaching === 'anthropic-ephemeral' ? { cacheStatus: reuse ? 'reused' : 'created' } : {}),
  });
  try {
    const answer = await compatibleRun(
      turnPrompt,
      {
        baseUrl: options.baseUrl,
        protocol: options.protocol,
        model,
        maxOutputTokens: compatibleOutputLimit({ ...connection, model }),
        promptCaching: options.promptCaching,
      },
      {
        ...context,
        ...(system ? { system } : {}),
        ...(reuse ? { messages: conv!.messages } : {}),
      },
      options.fetcher,
    );
    if (session) {
      options.conversations.set(session, {
        identity,
        sent: prompt,
        messages: [...(reuse ? conv!.messages : []), { role: 'user', content: turnPrompt }, { role: 'assistant', content: answer }],
      });
      session.onClose = () => {
        options.conversations.delete(session);
      };
    }
    return answer;
  } catch (error) {
    if (session) options.conversations.delete(session);
    if (context.signal.aborted) throw new Error('CANCELLED');
    if (error instanceof Error && DIRECT_ERROR_MAP[error.message])
      throw Object.assign(new Error(DIRECT_ERROR_MAP[error.message]), { retryAfterMs: (error as any).retryAfterMs });
    throw error;
  }
}

export class CodexAdapter implements ProviderAdapter {
  private directConversations = new WeakMap<ProviderSession, DirectConversation>();
  constructor(private directFetcher?: typeof fetch) {}
  async run(prompt: string, connection: Connection, context: ProviderContext) {
    if (this.directFetcher && connection.mode === 'api' && !connection.customRuntime && !context.webSearch && context.key) {
      return runDirectHttpApi(prompt, connection, context, {
        baseUrl: 'https://api.openai.com/v1',
        protocol: 'openai',
        defaultModel: 'gpt-4.1',
        fetcher: this.directFetcher,
        conversations: this.directConversations,
      });
    }
    return recoverSessionTurn(context, attempt => this.turn(prompt, connection, attempt));
  }
  private async turn(prompt: string, connection: Connection, context: ProviderContext) {
    const started = Date.now();
    if (context.signal.aborted) throw new Error('CANCELLED');
    const session = context.webSearch ? undefined : context.session;
    const system = context.system || '';
    const identity = providerSessionKey(connection, context);
    // Continue the run's open thread when this prompt only adds to what it already holds (tool results).
    const reuse = Boolean(
      session?.rpc &&
      session.threadId &&
      session.system === system &&
      session.model === (connection.model || '') &&
      session.identity === identity &&
      session.sent &&
      prompt.startsWith(session.sent) &&
      !context.images?.length,
    );
    const resetReason =
      session?.sent && !reuse
        ? session.system !== system
          ? 'system-changed'
          : session.model !== (connection.model || '')
            ? 'model-changed'
            : context.images?.length
              ? 'images'
              : session.identity !== identity
                ? 'connection-changed'
                : 'prefix-changed'
        : undefined;
    if (session && !reuse) await session.closeAndWait();
    if (context.signal.aborted) throw new Error('CANCELLED');
    const rpc = reuse ? session!.rpc! : createRpc(connection, context);
    let text = '';
    const abort = () => {
      rpc.close();
      session?.close();
    };
    context.signal.addEventListener('abort', abort, { once: true });
    let keep = false;
    try {
      let threadId = session?.threadId || '';
      if (!reuse) {
        await initialize(rpc, 'openai');
        if (context.key) await rpc.request('account/login/start', { type: 'apiKey', apiKey: context.key });
        // No file or shell tools. Documents and instructions are supplied by the host.
        const result = await rpc.request('thread/start', {
          cwd: context.cwd,
          model: connection.model || undefined,
          approvalPolicy: 'untrusted',
          sandbox: 'read-only',
          config: { web_search: context.webSearch ? 'live' : 'disabled', features: { shell_tool: false }, mcp_servers: {} },
          // Developer instructions rank above the user message. The Codex base prompt stays in place:
          // ChatGPT-plan sign-ins have rejected requests whose base instructions were replaced.
          ...(context.system ? { developerInstructions: context.system } : {}),
          ephemeral: true,
        });
        threadId = result.thread.id;
        if (session) {
          Object.assign(session, {
            rpc,
            threadId,
            system,
            identity,
            model: connection.model || '',
            usage: { input: 0, output: 0, total: 0 },
          });
          rpc.onClose(() => {
            if (session.rpc === rpc) session.close();
          });
        }
      }
      const input = reuse ? prompt.slice(session!.sent.length) : prompt;
      context.onTransport?.({
        mode: reuse ? 'delta' : 'full',
        sentChars: input.length,
        startupMs: reuse ? 0 : Date.now() - started,
        resetReason,
      });
      const base = session?.usage || { input: 0, output: 0, total: 0 };
      const answer = await (async () => {
        const result = { thread: { id: threadId } };
        return await new Promise<string>((resolve, reject) => {
          let unsubscribe = () => {};
          const cleanup = () => {
            clearTimeout(timer);
            unsubscribe();
            context.signal.removeEventListener('abort', onAbort);
          };
          const fail = (error: Error) => {
            cleanup();
            reject(error);
          };
          const timer = setTimeout(() => {
            fail(new Error('PROVIDER_TIMEOUT'));
            rpc.close();
          }, 600_000);
          const onAbort = () => fail(new Error('CANCELLED'));
          context.signal.addEventListener('abort', onAbort, { once: true });
          unsubscribe = rpc.onClose(fail);
          if (context.signal.aborted) {
            onAbort();
            return;
          }
          rpc.onNotification = (method, params) => {
            if (context.webSearch && ['item/started', 'item/completed'].includes(method) && params.item?.type === 'webSearch') {
              context.onWebActivity?.(
                method === 'item/completed'
                  ? 'complete'
                  : params.item.action?.type === 'openPage' || params.item.action?.type === 'findInPage'
                    ? 'read'
                    : 'search',
              );
            }
            if (method === 'item/agentMessage/delta') {
              text += params.delta;
              context.emit(params.delta);
            }
            if (method === 'item/reasoning/summaryTextDelta' && typeof params.delta === 'string') context.onReasoning?.(params.delta);
            // The thread total covers every turn on the thread; report this turn's part of it.
            if (method === 'thread/tokenUsage/updated' && params.tokenUsage?.total) {
              const t = params.tokenUsage.total;
              const now = {
                input: t.inputTokens || 0,
                output: t.outputTokens || 0,
                total: t.totalTokens || 0,
                ...(Number.isSafeInteger(t.cachedInputTokens) && t.cachedInputTokens >= 0 ? { cachedInput: t.cachedInputTokens } : {}),
              };
              if (session) session.usage = now;
              context.onUsage?.(combineUsage(now, base, 'delta'));
            }
            // Codex reports why a turn failed (usage limit, unsupported model, expired sign-in) here.
            if (method === 'error' && params?.error?.message)
              rpc.note(
                'error: ' + params.error.message + (params.error.codexErrorInfo ? ' ' + JSON.stringify(params.error.codexErrorInfo) : ''),
              );
            if (method === 'turn/completed') {
              cleanup();
              if (params.turn?.error?.message)
                rpc.note(
                  'turn failed: ' +
                    params.turn.error.message +
                    (params.turn.error.codexErrorInfo ? ' ' + JSON.stringify(params.turn.error.codexErrorInfo) : ''),
                );
              if (params.turn?.status === 'completed') resolve(text);
              else reject(new Error('PROVIDER_REQUEST_FAILED'));
            }
          };
          rpc
            .request('turn/start', {
              threadId: result.thread.id,
              input: [
                { type: 'text', text: input },
                ...(context.images || []).map(i => ({ type: 'image', url: `data:${i.mime};base64,${i.data}` })),
              ],
              ...(context.effort ? { effort: context.effort } : {}),
              ...(context.jsonSchema ? { outputSchema: strictJsonSchema(context.jsonSchema) } : {}),
            })
            .catch(fail);
        });
      })();
      if (session) {
        session.sent = prompt;
        keep = true;
      }
      return answer;
    } catch (error) {
      session?.close();
      throw runtimeError(error, rpc);
    } finally {
      context.signal.removeEventListener('abort', abort);
      if (!keep) await rpc.closeAndWait().catch(() => {});
    }
  }
}

export class GeminiAdapter implements ProviderAdapter {
  constructor(
    private api = new GeminiApiAdapter(),
    private defaultDirectApi = false,
  ) {}
  async run(prompt: string, connection: Connection, context: ProviderContext) {
    // Production adapter('gemini') enables defaultDirectApi so all standard Gemini API key text/receipt calls use
    // native REST (zero Gemini CLI subprocess overhead). Web search, non-receipt images, OAuth, and custom runtimes stay on CLI.
    const wantsRest = this.defaultDirectApi || connection.promptCaching === 'gemini-explicit' || Boolean(context.receiptOcr);
    if (
      connection.mode === 'api' &&
      wantsRest &&
      !connection.customRuntime &&
      !context.webSearch &&
      (!context.images?.length || context.receiptOcr)
    ) {
      return this.api.run(prompt, connection, context);
    }
    return recoverSessionTurn(context, attempt => this.turn(prompt, connection, attempt));
  }
  private async turn(prompt: string, connection: Connection, context: ProviderContext) {
    const started = Date.now();
    if (context.signal.aborted) throw new Error('CANCELLED');
    const session = context.webSearch ? undefined : context.session;
    const system = context.jsonSchema
      ? [context.system, jsonSchemaInstruction(context.jsonSchema)].filter(Boolean).join('\n\n')
      : context.system || '';
    const identity = providerSessionKey(connection, context);
    // Every tool turn of a run continues on one Gemini CLI process and ACP session, sending only the new tool results,
    // instead of starting the CLI again and resending the whole prompt each turn.
    const reuse = Boolean(
      session?.rpc &&
      session.threadId &&
      session.system === system &&
      session.model === (connection.model || '') &&
      session.identity === identity &&
      session.sent &&
      prompt.startsWith(session.sent) &&
      !context.images?.length,
    );
    const resetReason =
      session?.sent && !reuse
        ? session.system !== system
          ? 'system-changed'
          : session.model !== (connection.model || '')
            ? 'model-changed'
            : context.images?.length
              ? 'images'
              : session.identity !== identity
                ? 'connection-changed'
                : 'prefix-changed'
        : undefined;
    if (session && !reuse) await session.closeAndWait();
    if (context.signal.aborted) throw new Error('CANCELLED');
    // Gemini CLI replaces its own coding-agent system prompt with the file named in GEMINI_SYSTEM_MD.
    // One file per conversation, so parallel tasks on the same connection never read each other's instructions.
    const systemFile = !reuse && system ? join(dirname(context.cwd), `system-${randomUUID()}.md`) : '';
    if (systemFile) await writeFile(systemFile, system, 'utf8');
    const removeSystemFile = () => (systemFile ? void rm(systemFile, { force: true }).catch(() => {}) : undefined);
    const rpc = reuse
      ? session!.rpc!
      : createRpc(connection, systemFile ? { ...context, env: { ...context.env, GEMINI_SYSTEM_MD: systemFile } } : context);
    let text = '';
    let keep = false;
    const searches = new Set<string>();
    const abort = () => {
      rpc.close();
      session?.close();
    };
    context.signal.addEventListener('abort', abort, { once: true });
    if (context.signal.aborted) abort();
    try {
      let sessionId = reuse ? session!.threadId : '';
      if (!reuse) {
        rpc.onText = line => {
          if (isGoogleLogin(line)) rpc.close('LOGIN_REQUIRED');
        };
        const capabilities = await initialize(rpc, 'gemini');
        if (context.images?.length && !capabilities.agentCapabilities?.promptCapabilities?.image) throw new Error('VISION_UNAVAILABLE');
        rpc.onRequest = async method => {
          if (method === 'session/request_permission') return { outcome: { outcome: 'cancelled' } };
          throw new Error('TOOL_DENIED');
        };
        await rpc.request('authenticate', { methodId: connection.mode === 'api' ? 'gemini-api-key' : 'oauth-personal' });
        sessionId = (await rpc.request('session/new', { cwd: context.cwd, mcpServers: [] })).sessionId;
        if (connection.model) await rpc.request('session/set_model', { sessionId, modelId: connection.model });
        if (session) {
          Object.assign(session, { rpc, threadId: sessionId, system, identity, model: connection.model || '', sent: '' });
          session.onClose = removeSystemFile;
          rpc.onClose(() => {
            if (session.rpc === rpc) session.close();
          });
        }
      }
      rpc.onNotification = (method, params) => {
        const update = params.update;
        if (update?.kind === 'search' && typeof update.toolCallId === 'string') searches.add(update.toolCallId);
        if (
          context.webSearch &&
          method === 'session/update' &&
          ['tool_call', 'tool_call_update'].includes(update?.sessionUpdate) &&
          (update.kind === 'search' || searches.has(update.toolCallId))
        ) {
          // Some CLI versions report a tool-result error as ACP "completed".
          const toolError = update.content?.some((part: any) => /Error performing web search/i.test(part.content?.text || ''));
          context.onWebActivity?.(
            update.status === 'failed' || toolError ? 'failed' : update.status === 'completed' ? 'complete' : 'search',
          );
        }
        if (
          method === 'session/update' &&
          params.update?.sessionUpdate === 'agent_message_chunk' &&
          params.update.content?.type === 'text'
        ) {
          text += params.update.content.text;
          context.emit(params.update.content.text);
        }
        if (method === 'session/update' && params.update?.sessionUpdate === 'agent_thought_chunk' && params.update.content?.type === 'text')
          context.onReasoning?.(params.update.content.text);
      };
      const input = reuse ? prompt.slice(session!.sent.length) : prompt;
      context.onTransport?.({
        mode: reuse ? 'delta' : 'full',
        sentChars: input.length,
        startupMs: reuse ? 0 : Date.now() - started,
        resetReason,
      });
      if (context.signal.aborted) throw new Error('CANCELLED');
      const promptResult = await rpc.request(
        'session/prompt',
        {
          sessionId,
          prompt: [{ type: 'text', text: input }, ...(context.images || []).map(i => ({ type: 'image', data: i.data, mimeType: i.mime }))],
        },
        600_000,
      );
      const rawCliUsage = promptResult?.usage || promptResult?.usageMetadata;
      if (rawCliUsage && typeof rawCliUsage === 'object') {
        const inputTok = Number(rawCliUsage.inputTokens ?? rawCliUsage.promptTokenCount ?? 0);
        const outputTok = Number(rawCliUsage.outputTokens ?? rawCliUsage.candidatesTokenCount ?? 0);
        const cachedTok = rawCliUsage.cachedInputTokens ?? rawCliUsage.cachedContentTokenCount;
        if (Number.isSafeInteger(inputTok) && Number.isSafeInteger(outputTok) && inputTok + outputTok > 0) {
          context.onUsage?.({
            input: inputTok,
            output: outputTok,
            total: inputTok + outputTok,
            ...(Number.isSafeInteger(cachedTok) && cachedTok >= 0 && cachedTok <= inputTok ? { cachedInput: cachedTok } : {}),
          });
        }
      }
      if (context.signal.aborted) throw new Error('CANCELLED');
      if (session) {
        session.sent = prompt;
        keep = true;
      }
      return text;
    } catch (error) {
      session?.close();
      throw runtimeError(error, rpc);
    } finally {
      context.signal.removeEventListener('abort', abort);
      if (!keep) {
        await rpc.closeAndWait().catch(() => {});
        removeSystemFile();
      }
    }
  }
}

/**
 * A parked Claude Code process (Agent SDK `prewarm()`), one per connection, so the next message does not wait for the
 * official CLI to start, load and sign in. Only host-level options are fixed at prewarm: no tools, no MCP, no settings
 * sources, a short base prompt. The task's instructions, folder, model and effort arrive with `claim()`. A spare holds
 * roughly 230-260 MB (SDK documentation), so it is closed after ten idle minutes, on sign-out or removal, policy
 * reload and app quit. Only completed text requests replenish it; real-account performance remains unverified here.
 */
type ClaudeSpare = {
  process: Promise<SpareProcess>;
  ready?: SpareProcess;
  key: string;
  controller: AbortController;
  timer: ReturnType<typeof setTimeout>;
};
// Closing the pool invalidates requests already finishing, so they cannot resurrect a process after logout/quit.
let claudeSpareEpoch = 0;
const claudeSpares = new Map<string, ClaudeSpare>();
const SPARE_IDLE_MS = 10 * 60_000;
const SPARE_SYSTEM = 'You are the STeP Desktop drafting assistant. Follow the instructions that follow.';
class SpareRefused extends Error {}
// The Agent SDK names some failures on the assistant message (`error`); the rest are explained from the runtime's own
// words, e.g. "Not logged in · Please run /login" when the saved sign-in has expired and was cleared.
const CLAUDE_ERROR_CODES: Record<string, string> = {
  authentication_failed: 'LOGIN_REQUIRED',
  verification_required: 'LOGIN_REQUIRED',
  oauth_org_not_allowed: 'PROVIDER_PERMISSION_DENIED',
  account_on_hold: 'PROVIDER_PERMISSION_DENIED',
  billing_error: 'PROVIDER_QUOTA',
  model_not_found: 'MODEL_NOT_AVAILABLE',
  overloaded: 'PROVIDER_BUSY',
};
/** A failed Claude turn as a code the interface explains, with the scrubbed runtime lines kept for diagnostics. */
export function claudeFailure(lines: string[], sdkError = '', fallback = 'PROVIDER_REQUEST_FAILED') {
  const code = CLAUDE_ERROR_CODES[sdkError] || explainRuntimeFailure(lines) || fallback;
  const detail = [...(sdkError ? [`sdk error: ${sdkError}`] : []), ...lines].map(line => scrub(String(line))).filter(Boolean);
  return Object.assign(new Error(code), { detail: detail.slice(-8) });
}
export const claudeSpareCount = (connectionId: string) => (claudeSpares.has(connectionId) ? 1 : 0);
export function closeClaudeSpares(connectionId?: string) {
  claudeSpareEpoch++;
  for (const [id, spare] of [...claudeSpares]) {
    if (connectionId && id !== connectionId) continue;
    claudeSpares.delete(id);
    clearTimeout(spare.timer);
    spare.controller.abort();
    void spare.process.then(
      p => p?.close?.(),
      () => {},
    );
  }
}
/** What the spare was started with: the account, runtime and environment it read at start-up. */
function claudeSpareKey(connection: Connection, options: ReturnType<typeof claudeSdkOptions>) {
  const env = Object.entries(options.env || {})
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return createHash('sha256')
    .update(JSON.stringify([connection.id, connection.mode, options.pathToClaudeCodeExecutable || '', options.executable || '', env]))
    .digest('hex');
}
function takeClaudeSpare(connectionId: string, key: string) {
  const spare = claudeSpares.get(connectionId);
  if (!spare) return undefined;
  if (spare.key !== key) {
    closeClaudeSpares(connectionId);
    return undefined;
  }
  // Never wait for prewarm: it is an optimization, not a prerequisite for sending/cancelling a request.
  if (!spare.ready) return undefined;
  claudeSpares.delete(connectionId);
  clearTimeout(spare.timer);
  return { process: spare.ready, controller: spare.controller };
}
/** Await the claim handshake without making cancellation depend on the SDK or an unbounded subprocess wait. */
function waitForClaudeClaim(process: SpareProcess, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const finish = (error?: Error) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      if (error) reject(error);
      else resolve();
    };
    const abort = () => finish(new Error('CANCELLED'));
    const timer = setTimeout(() => finish(new Error('PROVIDER_REQUEST_FAILED')), 15_000);
    signal.addEventListener('abort', abort, { once: true });
    process.claimed.then(
      () => finish(),
      error => finish(String(error?.message).startsWith('option_not_applied') ? new Error('MODEL_UNAVAILABLE') : new SpareRefused()),
    );
    if (signal.aborted) abort();
  });
}
function ensureClaudeSpare(sdk: any, connection: Connection, options: ReturnType<typeof claudeSdkOptions>, key: string) {
  if (typeof sdk?.prewarm !== 'function' || claudeSpares.has(connection.id)) return;
  const controller = new AbortController();
  let process: Promise<SpareProcess>;
  try {
    process = Promise.resolve(
      sdk.prewarm({
        options: {
          ...options,
          systemPrompt: SPARE_SYSTEM,
          tools: [],
          allowedTools: [],
          mcpServers: {},
          strictMcpConfig: true,
          settingSources: [],
          persistSession: false,
          includePartialMessages: true,
          abortController: controller,
          maxTurns: MAX_TOOL_TURNS + 1,
          canUseTool: async () => ({ behavior: 'deny', message: 'Only host-managed drafting is available.' }),
        },
      }),
    );
  } catch {
    return;
  }
  const timer = setTimeout(() => {
    if (claudeSpares.get(connection.id)?.process === process) closeClaudeSpares(connection.id);
  }, SPARE_IDLE_MS);
  (timer as any).unref?.();
  const drop = () => {
    if (claudeSpares.get(connection.id)?.process !== process) return;
    claudeSpares.delete(connection.id);
    clearTimeout(timer);
  };
  const spare: ClaudeSpare = { process, key, controller, timer };
  claudeSpares.set(connection.id, spare);
  void process.then(p => {
    // A discarded pending spare may resolve later. closeClaudeSpares owns its cleanup; never return it to the pool.
    void p.claimed.catch(() => {});
    if (claudeSpares.get(connection.id) !== spare) return;
    spare.ready = p;
    void p.exited.then(drop, drop);
  }, drop);
}

export class ClaudeAdapter implements ProviderAdapter {
  private conversations = new WeakMap<
    ProviderSession,
    { stream: Query; input: InputQueue<SDKUserMessage>; controller: AbortController; identity: string; sent: string; usage: TokenCount }
  >();
  private directConversations = new WeakMap<ProviderSession, DirectConversation>();
  constructor(
    private loadSdk = () => import('@anthropic-ai/claude-agent-sdk'),
    private directFetcher?: typeof fetch,
  ) {}
  async run(prompt: string, connection: Connection, context: ProviderContext) {
    // Fast path for official Claude API keys: direct Anthropic Messages HTTP SSE with automatic ephemeral caching,
    // extended thinking, and passive anthropic-ratelimit-* telemetry — zero 250 MB CLI/SDK subprocess overhead.
    if (this.directFetcher && connection.mode === 'api' && !connection.customRuntime && !context.webSearch && context.key) {
      return runDirectHttpApi(prompt, connection, context, {
        baseUrl: 'https://api.anthropic.com/v1',
        protocol: 'anthropic',
        defaultModel: 'claude-sonnet-4-5',
        promptCaching: connection.promptCaching === 'off' ? 'off' : 'anthropic-ephemeral',
        fetcher: this.directFetcher,
        conversations: this.directConversations,
      });
    }
    // A retained conversation that dies between tool turns is tried once more from a fresh start, as Codex/Gemini are.
    const held = context.session && !context.webSearch && !context.images?.length ? this.conversations.get(context.session) : undefined;
    const continuing = Boolean(held && held.identity === providerSessionKey(connection, context) && prompt.startsWith(held.sent));
    return recoverSessionTurn(context, attempt => this.turn(prompt, connection, attempt), continuing, retainedSdkError);
  }
  private async turn(prompt: string, connection: Connection, context: ProviderContext, useSpare = true): Promise<string> {
    const started = Date.now();
    if (context.signal.aborted) throw new Error('CANCELLED');
    if (context.effort && !['low', 'medium', 'high', 'xhigh', 'max'].includes(context.effort)) throw new Error('INVALID_INPUT');
    const spareEpoch = claudeSpareEpoch;
    const authOptions = claudeSdkOptions(connection, context);
    const sdk = await this.loadSdk();
    const { query } = sdk;
    const spareKey = claudeSpareKey(connection, authOptions);
    if (context.signal.aborted) throw new Error('CANCELLED');
    const session = !context.webSearch && !context.images?.length ? context.session : undefined;
    const identity = providerSessionKey(connection, context);
    let conversation = session ? this.conversations.get(session) : undefined;
    const reuse = Boolean(conversation && conversation.identity === identity && prompt.startsWith(conversation.sent));
    if (session && !reuse) {
      await session.closeAndWait();
      conversation = undefined;
    }
    if (context.signal.aborted) throw new Error('CANCELLED');
    // A new conversation without search or images can start on the parked spare.
    const spare =
      useSpare && !reuse && !context.webSearch && !context.images?.length ? takeClaudeSpare(connection.id, spareKey) : undefined;
    let retryCold = false;
    const controller = conversation?.controller || spare?.controller || new AbortController(),
      abort = () => {
        controller.abort();
        if (session) session.close();
      };
    context.signal.addEventListener('abort', abort, { once: true });
    let text = '';
    let stream: Query | undefined;
    let keep = false;
    let completed = false;
    // What the runtime said about a failure before it ended the turn or exited.
    const said: string[] = [];
    let sdkError = '';
    try {
      if (context.signal.aborted) throw new Error('CANCELLED');
      const system = context.jsonSchema
        ? [context.system, jsonSchemaInstruction(context.jsonSchema)].filter(Boolean).join('\n\n')
        : context.system;
      const input = conversation?.input || (session ? new InputQueue<SDKUserMessage>() : undefined);
      const delta = reuse ? prompt.slice(conversation!.sent.length) : prompt;
      if (input) input.push({ type: 'user', session_id: '', parent_tool_use_id: null, message: { role: 'user', content: delta } });
      if (spare && !conversation) {
        try {
          stream = spare.process.claim({
            prompt: input || prompt,
            options: {
              cwd: context.cwd,
              ...(connection.model ? { model: connection.model } : {}),
              ...(system ? { appendSystemPrompt: system } : {}),
              ...(context.effort ? { settings: { effortLevel: context.effort as EffortLevel } } : {}),
            },
          });
        } catch {
          // SDK synchronous claim refusals happen before the prompt is sent.
          throw new SpareRefused();
        }
        await waitForClaudeClaim(spare.process, context.signal);
      }
      stream = (stream ||
        conversation?.stream ||
        query({
          prompt:
            input ||
            (context.images?.length
              ? (async function* () {
                  yield {
                    type: 'user' as const,
                    session_id: '',
                    parent_tool_use_id: null,
                    message: {
                      role: 'user' as const,
                      content: [
                        { type: 'text' as const, text: prompt },
                        ...(context.images || []).map(i => ({
                          type: 'image' as const,
                          source: { type: 'base64' as const, media_type: i.mime, data: i.data },
                        })),
                      ],
                    },
                  };
                })()
              : prompt),
          options: {
            cwd: context.cwd,
            ...authOptions,
            model: connection.model || undefined,
            ...(system ? { systemPrompt: system } : {}),
            ...(context.effort ? { effort: context.effort as EffortLevel } : {}),
            tools: context.webSearch ? ['WebSearch'] : [],
            allowedTools: [],
            mcpServers: {},
            strictMcpConfig: true,
            settingSources: [],
            persistSession: false,
            includePartialMessages: true,
            abortController: controller,
            maxTurns: context.webSearch ? 6 : session ? MAX_TOOL_TURNS + 1 : 1,
            ...(context.webSearch
              ? {
                  hooks: {
                    PreToolUse: [
                      {
                        hooks: [
                          async (input: any) => {
                            if (input.tool_name !== 'WebSearch')
                              return {
                                hookSpecificOutput: {
                                  hookEventName: 'PreToolUse' as const,
                                  permissionDecision: 'deny' as const,
                                  permissionDecisionReason: 'Only public web search is available.',
                                },
                              };
                            context.onWebActivity?.('search');
                            return {};
                          },
                        ],
                      },
                    ],
                    PostToolUse: [
                      {
                        matcher: 'WebSearch',
                        hooks: [
                          async () => {
                            context.onWebActivity?.('complete');
                            return {};
                          },
                        ],
                      },
                    ],
                    PostToolUseFailure: [
                      {
                        matcher: 'WebSearch',
                        hooks: [
                          async () => {
                            context.onWebActivity?.('failed');
                            return {};
                          },
                        ],
                      },
                    ],
                  },
                }
              : {}),
            canUseTool: async (name, input) =>
              context.webSearch && name === 'WebSearch'
                ? { behavior: 'allow', updatedInput: input }
                : { behavior: 'deny', message: 'Only host-managed drafting is available.' },
          },
        })) as Query;
      if (session && !conversation) {
        conversation = { stream, input: input!, controller, identity, sent: '', usage: { input: 0, output: 0, total: 0 } };
        this.conversations.set(session, conversation);
        session.onClose = () => {
          input!.close();
          controller.abort();
          stream?.close();
          this.conversations.delete(session);
        };
      }
      context.onTransport?.({
        mode: reuse ? 'delta' : 'full',
        sentChars: delta.length,
        startupMs: reuse ? 0 : Date.now() - started,
        ...(spare && !reuse ? { resetReason: 'prewarmed' } : {}),
      });
      // Manual iteration preserves the SDK process after a result; for-await would close it on return.
      while (true) {
        const next = await stream.next();
        if (next.done) {
          if (session) throw new Error('PROVIDER_SESSION_INVALID');
          break;
        }
        const message = next.value;
        if (message.type === 'assistant' && message.error) {
          sdkError = message.error;
          for (const part of message.message?.content || []) if (part.type === 'text' && part.text) said.push(part.text);
        }
        if (message.type === 'stream_event' && message.event.type === 'content_block_delta' && message.event.delta.type === 'text_delta') {
          text += message.event.delta.text;
          context.emit(message.event.delta.text);
        }
        if (
          message.type === 'stream_event' &&
          message.event.type === 'content_block_delta' &&
          message.event.delta.type === 'thinking_delta'
        )
          context.onReasoning?.(message.event.delta.thinking);
        if (message.type === 'result' && message.usage) {
          const models = message.modelUsage && Object.values(message.modelUsage);
          if (models?.length) {
            const total = models.reduce(
              (sum, usage) =>
                combineUsage(
                  sum,
                  providerUsage('anthropic', {
                    input_tokens: usage.inputTokens,
                    output_tokens: usage.outputTokens,
                    cache_read_input_tokens: usage.cacheReadInputTokens,
                    cache_creation_input_tokens: usage.cacheCreationInputTokens,
                  }),
                ),
              { input: 0, output: 0, total: 0 } as TokenCount,
            );
            context.onUsage?.(combineUsage(total, conversation?.usage || { input: 0, output: 0, total: 0 }, 'delta'));
            if (conversation) conversation.usage = total;
          } else context.onUsage?.(providerUsage('anthropic', message.usage));
        }
        if (message.type === 'result' && (message.is_error || message.subtype !== 'success'))
          throw claudeFailure(
            [
              ...said,
              ...('errors' in message ? message.errors || [] : []),
              ...('result' in message && message.result ? [message.result] : []),
            ],
            sdkError,
          );
        if (message.type === 'result' && message.subtype === 'success' && !text) {
          text = message.result;
          context.emit(text);
        }
        if (message.type === 'result' && session) {
          conversation!.sent = prompt;
          keep = true;
          break;
        }
      }
      completed = true;
      return text;
    } catch (error) {
      if (context.signal.aborted) throw new Error('CANCELLED');
      // The spare could not take this conversation: start the same message cold, once.
      if (error instanceof SpareRefused) retryCold = true;
      else if (Array.isArray((error as any)?.detail)) throw error;
      else
        throw claudeFailure(
          [...said, String(error)],
          sdkError,
          error instanceof Error && /^[A-Z_]+$/.test(error.message) ? error.message : 'PROVIDER_REQUEST_FAILED',
        );
    } finally {
      context.signal.removeEventListener('abort', abort);
      if (!keep) {
        if (session) await session.closeAndWait();
        else stream?.close?.();
        if (spare) {
          spare.controller.abort();
          spare.process.close();
        }
      }
      // Park a fresh spare for the next message (search and image runs use their own options; they do not need one).
      if (completed && !context.signal.aborted && spareEpoch === claudeSpareEpoch && !context.webSearch && !context.images?.length)
        ensureClaudeSpare(sdk, connection, authOptions, spareKey);
    }
    if (retryCold) return this.turn(prompt, connection, context, false);
    return text;
  }
}

export function claudeSdkOptions(
  connection: Connection,
  context: Pick<ProviderContext, 'env' | 'key'>,
): {
  env: NodeJS.ProcessEnv;
  pathToClaudeCodeExecutable?: string;
  executable?: 'node';
} {
  if (connection.mode === 'api') {
    if (!context.key) throw new Error('API_KEY_REQUIRED');
    return { env: { ...context.env, ANTHROPIC_API_KEY: context.key } };
  }
  if (connection.mode === 'oauth') {
    return {
      env: {
        ...anthropicEnv(context.env),
        ANTHROPIC_API_KEY: undefined,
        ANTHROPIC_AUTH_TOKEN: undefined,
        CLAUDE_CODE_OAUTH_TOKEN: undefined,
        ANTHROPIC_BASE_URL: undefined,
      },
    };
  }
  if (!connection.executable) throw new Error('CLAUDE_CODE_NOT_FOUND');
  const script = /\.[cm]?js$/i.test(connection.executable);
  return {
    pathToClaudeCodeExecutable: connection.executable,
    ...(script ? { executable: process.execPath as 'node' } : {}),
    // Explicitly unset ambient auth even in SDK versions that merge process.env.
    env: {
      ...claudeEnv(context.env),
      ANTHROPIC_API_KEY: undefined,
      ANTHROPIC_AUTH_TOKEN: undefined,
      CLAUDE_CODE_OAUTH_TOKEN: undefined,
      ANTHROPIC_BASE_URL: undefined,
      CLAUDE_CODE_USE_BEDROCK: undefined,
      CLAUDE_CODE_USE_VERTEX: undefined,
      CLAUDE_CODE_USE_FOUNDRY: undefined,
      ...(script ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
    },
  };
}

// A Google sign-in URL on stdout means cached credentials are missing or expired.
export function googleLoginUrl(line: string) {
  const match = /https:\/\/accounts\.google\.com\/\S+/.exec(line);
  if (!match) return undefined;
  try {
    const url = new URL(match[0]);
    return url.protocol === 'https:' && url.hostname === 'accounts.google.com' ? url : undefined;
  } catch {
    return undefined;
  }
}
const isGoogleLogin = (line: string) => Boolean(googleLoginUrl(line));
const text = (value: unknown, limit: number) => (typeof value === 'string' ? value.trim().slice(0, limit) : '');
const positiveInt = (value: unknown, min: number, max: number) => {
  const n = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value.trim()) : typeof value === 'number' ? value : NaN;
  return Number.isSafeInteger(n) && n >= min && n <= max ? n : undefined;
};
const pricePerMillion = (value: unknown): number | undefined => {
  const n = typeof value === 'string' ? Number(value.trim()) : typeof value === 'number' ? value : NaN;
  if (!Number.isFinite(n) || n < 0 || n > 10_000) return undefined;
  // OpenRouter reports USD per token (e.g. "0.000003" = $3/1M); direct catalogs may already report USD per 1M.
  const scaled = n > 0 && n < 0.01 ? n * 1_000_000 : n;
  return Math.round(scaled * 10_000) / 10_000;
};
function normalizePricing(raw: any): ModelPricing | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const input = pricePerMillion(raw.input ?? raw.prompt);
  const output = pricePerMillion(raw.output ?? raw.completion);
  if (input === undefined || output === undefined) return undefined;
  const cachedInput = pricePerMillion(raw.cachedInput ?? raw.input_cache_read);
  const cacheWriteInput = pricePerMillion(raw.cacheWriteInput ?? raw.input_cache_write);
  return {
    input,
    output,
    ...(cachedInput !== undefined ? { cachedInput } : {}),
    ...(cacheWriteInput !== undefined ? { cacheWriteInput } : {}),
  };
}
// Provider catalogs are untrusted input: keep short plain strings, bounded metadata, and a bounded list.
export function normalizeModels(items: unknown[]): ModelOption[] {
  const seen = new Set<string>(),
    models: ModelOption[] = [];
  for (const item of items as any[]) {
    const id = text(item?.id, 160);
    if (!id || !/^[\w.:/@-]+$/.test(id) || seen.has(id) || models.length >= 200) continue;
    seen.add(id);
    const efforts = (Array.isArray(item.efforts) ? item.efforts : [])
      .map((e: any) => ({ id: text(e?.id, 20), description: text(e?.description, 200) || undefined }))
      .filter((e: any) => /^[a-z]+$/.test(e.id))
      .slice(0, 10);
    const defaultEffort = efforts.some((e: any) => e.id === item.defaultEffort) ? item.defaultEffort : undefined;
    const contextWindow = positiveInt(item.contextWindow, 1024, 10_000_000);
    const maxOutputTokens = positiveInt(item.maxOutputTokens, 256, 1_000_000);
    const pricing = normalizePricing(item.pricing);
    const supportsVision = typeof item.supportsVision === 'boolean' ? item.supportsVision : undefined;
    const supportsReasoning = typeof item.supportsReasoning === 'boolean' ? item.supportsReasoning : undefined;
    const supportsTools = typeof item.supportsTools === 'boolean' ? item.supportsTools : undefined;
    const nativeToolCalls = item.nativeToolCalls === true;
    const nativeToolLoop = nativeToolCalls && item.nativeToolLoop === true;
    models.push({
      id,
      label: text(item.label, 160) || id,
      description: text(item.description, 300) || undefined,
      isDefault: item.isDefault === true || undefined,
      ...(efforts.length ? { efforts, defaultEffort } : {}),
      ...(contextWindow !== undefined ? { contextWindow } : {}),
      ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
      ...(pricing ? { pricing } : {}),
      ...(supportsVision !== undefined ? { supportsVision } : {}),
      ...(supportsReasoning !== undefined ? { supportsReasoning } : {}),
      ...(supportsTools !== undefined ? { supportsTools } : {}),
      ...(nativeToolCalls ? { nativeToolCalls } : {}),
      ...(nativeToolLoop ? { nativeToolLoop } : {}),
    });
  }
  return models;
}

/** Direct REST model catalog lookup for Gemini API keys (avoids spawning Gemini CLI). */
export async function geminiApiModels(
  key: string,
  baseUrl = 'https://generativelanguage.googleapis.com',
  fetcher: typeof fetch = fetch,
): Promise<ModelOption[]> {
  const url = baseUrl.replace(/\/$/, '') + '/v1beta/models?pageSize=100';
  const response = await fetcher(url, {
    headers: { accept: 'application/json', 'x-goog-api-key': key },
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    return [];
  }
  const body = (await response.json()) as { models?: unknown };
  if (!Array.isArray(body?.models) || !body.models.length) return [];
  const items = (body.models as any[])
    .filter(m => {
      const id = String(m?.name || '').replace(/^models\//, '');
      const methods = Array.isArray(m?.supportedGenerationMethods) ? m.supportedGenerationMethods : [];
      return /^gemini-/.test(id) && (!methods.length || methods.includes('generateContent'));
    })
    .map(m => {
      const id = String(m.name).replace(/^models\//, '');
      const catalog = lookupCatalogModel(id);
      const thinking = Boolean(m.thinking) || /^gemini-(?:2\.5|[3-9])/.test(id);
      return {
        id,
        label: m.displayName || id,
        description: m.description,
        isDefault: id === 'gemini-2.5-flash',
        contextWindow: m.inputTokenLimit ?? catalog?.contextWindow,
        maxOutputTokens: m.outputTokenLimit ?? catalog?.maxOutputTokens,
        pricing: catalog?.pricing,
        supportsVision: catalog?.supportsVision ?? true,
        supportsReasoning: thinking,
        ...(thinking ? { efforts: [{ id: 'low' }, { id: 'medium' }, { id: 'high' }] } : {}),
      };
    });
  return normalizeModels(items);
}

/** Direct REST model catalog lookup for Anthropic API keys (avoids spawning Agent SDK subprocess). */
export async function anthropicApiModels(key: string, fetcher: typeof fetch = fetch): Promise<ModelOption[]> {
  const response = await fetcher('https://api.anthropic.com/v1/models?limit=100', {
    headers: { accept: 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    return [];
  }
  const body = (await response.json()) as { data?: unknown };
  if (!Array.isArray(body?.data) || !body.data.length) return [];
  const items = (body.data as any[]).map(m => {
    const id = String(m?.id || '');
    const catalog = lookupCatalogModel(id);
    const reasoning = catalog?.supportsReasoning ?? /^claude-(?:3[-.]7|sonnet-4|opus-4|haiku-4)/.test(id);
    return {
      id,
      label: m.display_name || id,
      contextWindow: catalog?.contextWindow ?? 200_000,
      maxOutputTokens: catalog?.maxOutputTokens ?? 16_384,
      pricing: catalog?.pricing,
      supportsVision: catalog?.supportsVision ?? true,
      supportsReasoning: reasoning,
      ...(reasoning ? { efforts: [{ id: 'low' }, { id: 'medium' }, { id: 'high' }, { id: 'max' }] } : {}),
    };
  });
  return normalizeModels(items);
}

/** Direct REST model catalog lookup for OpenAI API keys (avoids spawning Codex CLI). */
export async function openAiApiModels(key: string, fetcher: typeof fetch = fetch): Promise<ModelOption[]> {
  const response = await fetcher('https://api.openai.com/v1/models', {
    headers: { accept: 'application/json', authorization: 'Bearer ' + key },
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    return [];
  }
  const body = (await response.json()) as { data?: unknown };
  if (!Array.isArray(body?.data) || !body.data.length) return [];
  const chatModel = /^(?:gpt-(?:4\.1|4o|[5-9])|o[134](?:$|-)|chatgpt-|codex)/i;
  const nonChat = /(?:audio|realtime|transcribe|tts|dall-e|embedding|moderation|whisper|image|search-preview|instruct)/i;
  const items = (body.data as any[])
    .filter(m => typeof m?.id === 'string' && chatModel.test(m.id) && !nonChat.test(m.id))
    .sort((a, b) => Number(b.created || 0) - Number(a.created || 0))
    .map(m => {
      const id = String(m.id);
      const catalog = lookupCatalogModel(id);
      const reasoning = catalog?.supportsReasoning ?? /^(?:gpt-[5-9]|o[134]|codex)/i.test(id);
      return {
        id,
        label: id,
        isDefault: id === 'gpt-4.1',
        contextWindow: catalog?.contextWindow,
        maxOutputTokens: catalog?.maxOutputTokens,
        pricing: catalog?.pricing,
        supportsVision: catalog?.supportsVision,
        supportsReasoning: reasoning,
        ...(reasoning ? { efforts: [{ id: 'low' }, { id: 'medium' }, { id: 'high' }] } : {}),
      };
    });
  return normalizeModels(items);
}

// Read provider catalogs through isolated runtime configuration. Antigravity's catalog does not prove account entitlement.
export async function listModels(
  connection: Connection,
  context: Pick<ProviderContext, 'cwd' | 'env' | 'key' | 'geminiBaseUrl'>,
): Promise<ModelOption[]> {
  if (connection.provider === 'antigravity') return antigravityModels(connection, context);
  if (connection.provider === 'compatible') return compatibleModels(connection, context.key);
  if (connection.provider === 'copilot') return copilotModels(context);
  if (connection.provider === 'gemini' && connection.mode === 'api' && !connection.customRuntime && context.key) {
    const direct = await geminiApiModels(context.key, context.geminiBaseUrl || undefined).catch(() => []);
    if (direct.length) return direct;
  }
  if (connection.provider === 'claude' && connection.mode === 'api' && !connection.customRuntime && context.key) {
    const direct = await anthropicApiModels(context.key).catch(() => []);
    if (direct.length) return direct;
  }
  if (connection.provider === 'openai' && connection.mode === 'api' && !connection.customRuntime && context.key) {
    const direct = await openAiApiModels(context.key).catch(() => []);
    if (direct.length) return direct;
  }
  if (connection.provider === 'claude') {
    const authOptions = claudeSdkOptions(connection, context);
    // The Agent SDK catalog is what Claude's own apps offer, including supported effort levels.
    const { query } = await import('@anthropic-ai/claude-agent-sdk');
    const controller = new AbortController();
    async function* idle(): AsyncGenerator<never> {
      await new Promise(resolve => controller.signal.addEventListener('abort', resolve, { once: true }));
    }
    const q = query({
      prompt: idle(),
      options: {
        cwd: context.cwd,
        ...authOptions,
        tools: [],
        allowedTools: [],
        mcpServers: {},
        strictMcpConfig: true,
        settingSources: [],
        persistSession: false,
        abortController: controller,
        canUseTool: async () => ({ behavior: 'deny', message: 'Model listing only.' }),
      },
    });
    let timer: NodeJS.Timeout | undefined;
    try {
      const models = await Promise.race([
        q.supportedModels(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('PROVIDER_TIMEOUT')), 60_000);
        }),
      ]);
      return normalizeModels(
        models.map(m => ({
          id: m.value,
          label: m.displayName,
          description: m.description,
          isDefault: m.value === 'default',
          efforts: ((m.supportsEffort && m.supportedEffortLevels) || []).map(id => ({ id })),
        })),
      );
    } finally {
      clearTimeout(timer);
      controller.abort();
      q.close();
    }
  }
  const rpc = createRpc(connection, context);
  try {
    await initialize(rpc, connection.provider);
    if (connection.provider === 'openai') {
      if (context.key) await rpc.request('account/login/start', { type: 'apiKey', apiKey: context.key });
      const items: unknown[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < 5; page++) {
        const result = await rpc.request('model/list', cursor ? { cursor } : {});
        items.push(
          ...(result.data || [])
            .filter((m: any) => !m.hidden)
            .map((m: any) => ({
              id: m.model || m.id,
              label: m.displayName,
              description: m.description,
              isDefault: m.isDefault,
              efforts: (m.supportedReasoningEfforts || []).map((e: any) => ({ id: e.reasoningEffort, description: e.description })),
              defaultEffort: m.defaultReasoningEffort,
            })),
        );
        cursor = result.nextCursor;
        if (!cursor) break;
      }
      return normalizeModels(items);
    }
    rpc.onRequest = async () => {
      throw new Error('TOOL_DENIED');
    };
    rpc.onText = line => {
      if (isGoogleLogin(line)) rpc.close('LOGIN_REQUIRED');
    };
    await rpc.request('authenticate', { methodId: connection.mode === 'api' ? 'gemini-api-key' : 'oauth-personal' });
    const session = await rpc.request('session/new', { cwd: context.cwd, mcpServers: [] });
    const current = session.models?.currentModelId;
    return normalizeModels(
      (session.models?.availableModels || []).map((m: any) => ({
        id: m.modelId,
        label: m.name,
        description: m.description,
        isDefault: m.modelId === current,
      })),
    );
  } finally {
    rpc.close();
  }
}

/**
 * The models an OpenAI-compatible (or Anthropic) service lists at GET {baseUrl}/models. A service without that list
 * still works with the model the employee typed, so a failure falls back to it.
 */
export async function compatibleModels(connection: Connection, key?: string, fetcher: typeof fetch = fetch): Promise<ModelOption[]> {
  const fallback = connection.model ? [{ id: connection.model, label: connection.model }] : [];
  let url: URL;
  try {
    url = new URL(String(connection.baseUrl || '').replace(/\/$/, '') + '/models');
  } catch {
    return fallback;
  }
  const headers: Record<string, string> = { accept: 'application/json' };
  if (connection.protocol === 'anthropic') {
    if (key) headers['x-api-key'] = key;
    headers['anthropic-version'] = '2023-06-01';
  } else if (key) headers.authorization = 'Bearer ' + key;
  try {
    const response = await fetcher(url, { headers, redirect: 'error', signal: AbortSignal.timeout(15_000) });
    if (!response.ok) {
      await response.body?.cancel();
      return fallback;
    }
    const body = (await response.json()) as { data?: unknown; models?: unknown };
    const items = Array.isArray(body?.data) ? body.data : Array.isArray(body?.models) ? body.models : [];
    const models: ModelOption[] = [];
    for (const item of items.slice(0, 2000) as any[]) {
      const id = text(item?.id ?? item?.name, 160);
      if (!id || models.some(m => m.id === id)) continue;
      const label = text(item?.name ?? item?.display_name, 160) || id;
      const description = text(item?.description, 300) || undefined;
      const contextWindow = positiveInt(
        item?.context_length ?? item?.top_provider?.context_length ?? item?.context_window,
        1024,
        10_000_000,
      );
      const maxOutputTokens = positiveInt(
        item?.top_provider?.max_completion_tokens ?? item?.max_completion_tokens ?? item?.max_output_tokens,
        256,
        1_000_000,
      );
      const pricing = normalizePricing(item?.pricing);
      const inputModalities = Array.isArray(item?.architecture?.input_modalities)
        ? item.architecture.input_modalities.map((v: unknown) => String(v).toLowerCase())
        : undefined;
      const supportsVision =
        typeof item?.supports_vision === 'boolean' ? item.supports_vision : inputModalities ? inputModalities.includes('image') : undefined;
      const params = Array.isArray(item?.supported_parameters)
        ? item.supported_parameters.map((v: unknown) => String(v).toLowerCase())
        : undefined;
      const supportsReasoning =
        typeof item?.supports_reasoning === 'boolean'
          ? item.supports_reasoning
          : params
            ? params.some((p: string) => p === 'reasoning' || p === 'include_reasoning' || p === 'reasoning_effort')
            : undefined;
      const supportsTools = typeof item?.supports_tools === 'boolean' ? item.supports_tools : params ? params.includes('tools') : undefined;
      // Listed by the organization's AI gateway only (its per-model nativeTools setting), never inferred from "tools".
      const nativeToolCalls = item?.native_tool_calls === true && supportsTools !== false;
      // The gateway's per-model nativeToolLoop setting: functions per tool and role-separated tool messages.
      const nativeToolLoop = nativeToolCalls && item?.native_tool_loop === true;
      models.push({
        id,
        label,
        ...(description ? { description } : {}),
        ...(id === connection.model ? { isDefault: true } : {}),
        ...(contextWindow !== undefined ? { contextWindow } : {}),
        ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
        ...(pricing ? { pricing } : {}),
        ...(supportsVision !== undefined ? { supportsVision } : {}),
        ...(supportsReasoning !== undefined ? { supportsReasoning } : {}),
        ...(supportsReasoning ? { efforts: [{ id: 'low' }, { id: 'medium' }, { id: 'high' }] } : {}),
        ...(supportsTools !== undefined ? { supportsTools } : {}),
        ...(nativeToolCalls ? { nativeToolCalls } : {}),
        ...(nativeToolLoop ? { nativeToolLoop } : {}),
      });
      if (models.length >= 500) break;
    }
    if (connection.model && !models.some(m => m.id === connection.model)) models.unshift(...fallback);
    return models.length ? models : fallback;
  } catch {
    return fallback;
  }
}

/**
 * The answer length to ask an OpenAI-compatible service for. A limit the policy or the connection sets wins. The
 * organization's AI gateway names each model's limit in /v1/models (kept on the connection's model list), so long drafts
 * such as a TOR are not cut at the 8,192-token default. Other services keep that default: asking for more can make a
 * low-credit account refuse the request.
 */
export function compatibleOutputLimit(connection: Pick<Connection, 'maxOutputTokens' | 'preset' | 'model' | 'models'>): number | undefined {
  if (connection.maxOutputTokens) return connection.maxOutputTokens;
  if (connection.preset !== ORGANIZATION_PRESET.id) return undefined;
  const listed = connection.models?.find(m => m.id === connection.model)?.maxOutputTokens;
  return Number.isSafeInteger(listed) && listed! >= 256 ? Math.min(listed!, 65_536) : undefined;
}

const MAX_COMPATIBLE_PROMPT_CHARS = 400_000;
const SAFE_COMPATIBLE_PROMPT_CHARS = 360_000;

export class CompatibleAdapter implements ProviderAdapter {
  constructor(private fetcher: typeof fetch = fetch) {}
  async run(prompt: string, connection: Connection, context: ProviderContext) {
    if (connection.promptCaching === 'gemini-explicit') throw new Error('INVALID_INPUT');
    if (prompt.length > MAX_COMPATIBLE_PROMPT_CHARS) {
      const maxPromptTokens = Math.max(1, Math.floor((tokens(prompt) * SAFE_COMPATIBLE_PROMPT_CHARS) / prompt.length));
      throw new ProviderPromptLimitError(maxPromptTokens, true);
    }
    const system = context.jsonSchema
      ? [context.system, jsonSchemaInstruction(context.jsonSchema)].filter(Boolean).join('\n\n')
      : context.system;
    try {
      return await compatibleRun(
        prompt,
        {
          baseUrl: connection.baseUrl || '',
          protocol: connection.protocol,
          model: connection.model,
          preset: connection.preset,
          maxOutputTokens: compatibleOutputLimit(connection),
          promptCaching: connection.promptCaching,
          providerRouting: connection.providerRouting,
        },
        system ? { ...context, system } : context,
        this.fetcher,
      );
    } catch (error) {
      if (context.signal.aborted) throw new Error('CANCELLED');
      const codes: Record<string, string> = {
        PROVIDER_NETWORK_FAILED: 'PROVIDER_NETWORK',
        PROVIDER_RATE_LIMIT: 'PROVIDER_BUSY',
        PROVIDER_UNAVAILABLE: 'PROVIDER_BUSY',
        PROVIDER_AUTH_FAILED: 'LOGIN_REQUIRED',
      };
      if (error instanceof Error && codes[error.message])
        throw Object.assign(new Error(codes[error.message]), { retryAfterMs: (error as any).retryAfterMs });
      throw error;
    }
  }
}
export function adapter(provider: string): ProviderAdapter {
  if (provider === 'antigravity') return new AntigravityAdapter();
  if (provider === 'compatible') return new CompatibleAdapter();
  if (provider === 'copilot') return new CopilotAdapter();
  if (provider === 'openai') return new CodexAdapter(fetch);
  if (provider === 'gemini') return new GeminiAdapter(new GeminiApiAdapter(), true);
  if (provider === 'claude') return new ClaudeAdapter(undefined, fetch);
  throw new Error('UNKNOWN_PROVIDER');
}
