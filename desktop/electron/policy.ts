import { parseReceiptCloudConfig, type ReceiptCloudConfig } from './receipt-cloud-config';
import { parseOrganizationAiConfig, type OrganizationAiConfig } from './organization-ai-config';
declare const __STEP_RECEIPT_CLOUD__: ReceiptCloudConfig | undefined;
declare const __STEP_ORGANIZATION_AI__: OrganizationAiConfig | undefined;
import { providerEndpoint } from '../../src/modules/providers/compatible.js';
import { readFileSync, existsSync, lstatSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { MIN_CONTEXT_WINDOW } from './compact';
import { DEFAULT_GOOGLE_SERVICES, GOOGLE_SERVICES, type GoogleService } from '../src/google-services';
import { DEFAULT_GOOGLE_CLIENT_ID } from './google-client';
import { managedPolicyPath, trustedManagedPolicyPath } from '../../src/utils/managed-policy.js';

/**
 * Organization policy for STeP Desktop. It lives where only an administrator can write:
 *   Windows: %ProgramData%\STeP\desktop-policy.json
 *   macOS:   /Library/Application Support/STeP/desktop-policy.json
 * Without the file the release defaults apply, including optional credential enrollment and developer opt-in.
 * Invalid or untrusted policy disables credential/demo capabilities. Employees can read the policy in Settings
 * but cannot change it; the app re-reads the file when it changes.
 */
export const FEATURES = [
  'toolLoop',
  'autoMode',
  'shellByAi',
  'autoMerge',
  'autopilot',
  'sandbox',
  'mcp',
  'lineGateway',
  'vision',
  'voice',
  'dictation',
  'copilot',
  'compatibleProviders',
  'providerPresets',
  'headless',
  'skillPacks',
  'staffSkills',
  'feedback',
  'cron',
  'coordinator',
  'memoryTeam',
  'autoRouting',
  'hybridSkillSelection',
  'chatClarification',
  'skillSuggestions',
  'morningBrief',
  'receiptVision',
  'autoUpdate',
  'knowledgePackRefresh',
  'localWhisper',
  'claudeSubscription',
  'antigravityNativeBridge',
  'nativeToolCalls',
  'learningReview',
  'ocrTrial',
  'answerCheck',
  'skillReview',
  'autoEffort',
  'maintenance',
  'developmentMode',
  'vault',
  'googleWorkspace',
] as const;
export type Feature = (typeof FEATURES)[number];
/** ask: ask before every edit or command. acceptEdits: reviewed file writes go ahead, commands ask. auto: full auto. */
export type PermissionMode = 'ask' | 'acceptEdits' | 'plan' | 'auto';
export const PERMISSION_MODES: PermissionMode[] = ['ask', 'acceptEdits', 'plan', 'auto'];
export type PathRule = { pattern: string; allow: boolean };
export type HookEvent =
  'session_start' | 'session_end' | 'user_prompt_submit' | 'pre_tool_use' | 'post_tool_use' | 'pre_compact' | 'post_compact' | 'stop';
export const HOOK_EVENTS: HookEvent[] = [
  'session_start',
  'session_end',
  'user_prompt_submit',
  'pre_tool_use',
  'post_tool_use',
  'pre_compact',
  'post_compact',
  'stop',
];
export type HookDefinition =
  | {
      type: 'prompt';
      event: HookEvent;
      prompt: string;
      matcher?: string;
      timeoutSeconds: number;
      blockOnFailure: boolean;
      priority: number;
    }
  | {
      type: 'command';
      event: HookEvent;
      command: string;
      matcher?: string;
      timeoutSeconds: number;
      blockOnFailure: boolean;
      priority: number;
    }
  | {
      type: 'http';
      event: HookEvent;
      url: string;
      headers: Record<string, string>;
      matcher?: string;
      timeoutSeconds: number;
      blockOnFailure: boolean;
      priority: number;
    };
export type McpServer = { profile?: 'google-workspace' } & (
  | { name: string; transport: 'stdio'; command: string; args: string[] }
  | { name: string; transport: 'http'; url: string; headers: Record<string, string> }
);
export type Policy = {
  source: 'managed' | 'default';
  features: Record<Feature, boolean>;
  permission: {
    modes: PermissionMode[];
    defaultMode: PermissionMode;
    pathRules: PathRule[];
    deniedCommands: string[];
    /** Administrator-scoped safe command patterns that may run without an interactive shell prompt after deny/sensitive checks. */
    allowedCommands?: string[];
    /** Administrator-scoped public domains that skip the per-domain site dialog while retaining URL privacy checks. */
    allowedDomains?: string[];
    /** Lets people remember a reviewed file write for the same file in the same workspace. Commands never are. */
    rememberApprovals: boolean;
  };
  hooks: HookDefinition[];
  mcpServers: McpServer[];
  /** US dollars per million tokens, keyed by model id or `provider:*`. */
  prices: Record<string, { input: number; output: number; cachedInput?: number; cacheWriteInput?: number }>;
  /** Model id or provider:*; only explicit administrator configuration changes adapter defaults. */
  modelLimits?: Record<
    string,
    { contextWindow?: number; maxOutputTokens?: number; promptCaching?: 'off' | 'anthropic-ephemeral' | 'gemini-explicit' }
  >;
  budgets: { dailyTokens?: number; monthlyCostUsd?: number };
  /** privateHosts: intranet hosts the assistant's browser may open although they resolve to private addresses. */
  network?: { proxyUrl?: string; privateHosts?: string[] };
  memory?: { teamDirectories: Record<string, string> };
  sandbox?: { image: string };
  providers?: { compatible: { name: string; baseUrl: string; protocol: 'openai' | 'anthropic' }[]; copilot?: { clientId: string } };
  voice?: { components: Record<string, { runtime: { url: string; sha256: string }; model: { url: string; sha256: string } }> };
  /**
   * approvedDigests: packs an administrator approved for everyone. submitUrl: the Apps Script web app (deployed from
   * scripts/skill-intake) that receives "เสนอให้องค์กรใช้"; absent means the organization's own intake
   * (DEFAULT_SKILL_SUBMIT_URL, owner's 2026-10-16 decision so no computer needs a policy for it).
   */
  skillPacks?: { approvedDigests: string[]; submitUrl?: string };
  transmissionConsent?: { allowRunScope: boolean };
  /**
   * SHA-256 (hex) of a passcode the administrator sets; when present, turning Dev mode on asks for it. Only the hash is
   * stored, so the policy file and this public repository never hold the passcode itself.
   */
  developmentPasscodeSha256?: string;
  /**
   * Standard consent (on by default, the behavior first trialled as "pilot mode"): fewer confirmation dialogs. Every
   * side-effect tool still asks each time. `false` restores the strict dialogs. With `checks.privacy` on, credentials
   * and sensitive data tied to a person are blocked and national ID numbers masked in both modes.
   */
  pilot: boolean;
  /**
   * Organization checks, off by default. authority: the router's approve/sign/submit BLOCK and ESCALATE (the AI cannot
   * perform those acts anyway). privacy: the personal-data and credential scan on text, files, memories and tool
   * results; off, nothing is masked, blocked or asked about on privacy grounds.
   */
  checks: { authority: boolean; privacy: boolean };
  /** Local receipt OCR has no external API or hosting fees. External receipt AI requires explicit administrator opt-in. */
  receiptLocalOnly?: boolean;
  receiptCloud?: ReceiptCloudConfig;
  googleWorkspace?: { clientId: string; domains: string[]; services: GoogleService[] };
  /**
   * "AI ขององค์กร": the organization's AI gateway, reached with the employee's organization Google sign-in (no AI key on
   * the computer). Bundled at build time or set here; null in managed policy removes it.
   */
  organizationAi?: OrganizationAiConfig;
  /** HTTPS Cloud Workspace gateway for the personal Active assistant. Managed deployment only. */
  activeAssistantGateway?: string;
  credentialStorage?: { sharedDevice?: boolean; blockHostExecution?: boolean };
  /** สรุปเช้านี้: whether an employee may let it read today's Calendar and Tasks every day without asking again. */
  morningBrief?: { rememberConsent: boolean };
  /** Signed/checksummed STeP Knowledge Pack source for refreshing org docs without a full Store release. */
  knowledgePack?: { manifestUrl: string; sha256?: string };
};

// Off until an administrator turns them on: anything that runs code, merges, or sends data somewhere new.
const DEFAULT_FEATURES: Record<Feature, boolean> = {
  toolLoop: true,
  // Full auto is offered like in other AI coding apps; commands still ask unless shellByAi is on.
  autoMode: true,
  shellByAi: false,
  autoMerge: false,
  autopilot: false,
  sandbox: false,
  mcp: false,
  lineGateway: false,
  // Images go to vision models like in other AI apps; with checks.privacy on they still pass the OCR scan first.
  vision: true,
  voice: false,
  // The microphone stays off until the organisation turns dictation on in its policy.
  dictation: false,
  copilot: false,
  compatibleProviders: false,
  // Well-known AI services (OpenRouter, DeepSeek, Qwen, MiniMax, Groq, Mistral, xAI, Ollama) at their official endpoints, each with the
  // employee's own key, like the ChatGPT, Claude and Gemini connections. A free-form endpoint still needs
  // compatibleProviders and an approved profile.
  providerPresets: true,
  headless: false,
  skillPacks: false,
  // Staff may import their own text-only Skills and use them on their own computer once the automated Standard v2 and
  // safety review finds nothing that fails (owner's decision, 2026-10-16). No hooks or agents; sharing beyond that
  // computer still needs an administrator. IT can set it to false.
  staffSkills: true,
  // "แจ้งปัญหา / เสนอแนะ": employees send a problem, an idea or a wrong answer to the administrators' intake sheet (the
  // same Apps Script as Skill proposals). Each send passes the privacy check and a confirmation of exactly what goes
  // (owner's decision, 2026-10-18). IT can set it to false.
  feedback: true,
  // งานตั้งเวลา: employees schedule their own tasks while the app is open. Each job asks for consent when saved, passes
  // the privacy check and ends as a draft for review (owner's decision, 2026-10-17). IT can set it to false.
  cron: true,
  // The draft composer offers this as an unchecked choice. Workers run only after the person reviews the plan.
  coordinator: true,
  memoryTeam: false,
  // The local Router picks Skills and Playbooks and asks clarifying questions only when an administrator turns it on.
  // Off, the hybrid selection stage or the AI's governed Skill tool can choose the procedure.
  autoRouting: false,
  // Preload confidently matched named procedures, otherwise ask the same AI to choose from metadata before answering.
  // Text-only edits and explicitly selected workflows keep their existing path. IT can disable the extra selection call.
  hybridSkillSelection: true,
  // In a new chat request that fits two or more Skills which would produce different work, the same selection call may
  // ask the employee which one they mean (one question with 2–4 choices, at most once per request, no extra model call).
  // Details a Skill needs are still asked by the answering AI. The old Router menus (autoRouting) asked on 78 of 224
  // benchmark requests, so they stay off. IT can set it to false.
  chatClarification: true,
  // While autoRouting is off, a Skill that clearly fits what the employee is typing is offered as one button above the
  // composer ("ลองใช้ Skill: …"); nothing changes unless they press it (owner's decision, 2026-10-18). Local matching
  // only, no model call. IT can set it to false.
  skillSuggestions: true,
  // สรุปเช้านี้ (owner's decision, 2026-10-17): a card on the chat home that reads today's Calendar and Google Tasks
  // after the employee agrees and works out the summary on this computer, with no model call. IT can set it to false.
  morningBrief: true,
  // The receipt check also lets a vision model read the receipt image and compares it with the local OCR, field by
  // field. Needs vision; with checks.privacy on the receipt image is never sent (strict, OCR-candidates-only mode).
  receiptVision: true,
  // The installed app checks for a newer version, downloads it in the background and offers "restart to update".
  // IT can set it to false where software is rolled out centrally.
  autoUpdate: true,
  // Checksum-verified STeP Knowledge Pack refresh lets staff pull updated organization documents between app releases.
  knowledgePackRefresh: true,
  // Checksum-verified local Whisper (whisper.cpp + GGML model) lets staff transcribe meeting audio completely offline
  // with any AI connection (including Claude, Antigravity, and Ollama). IT can set it to false.
  localWhisper: true,
  // The employee's own Claude plan through Claude Code in the app: the official, unmodified Claude Code runs the chat
  // and each employee signs in to their own Claude account on Anthropic's page. Off until Anthropic confirms how its
  // Claude Code terms apply (docs/claude-subscription.md); pilot machines turn it on in the managed policy.
  claudeSubscription: false,
  // Antigravity chats call STeP tools through the governed step_host MCP bridge inside one agy turn, instead of a
  // step-tool text block and a new turn per tool. Every call still goes through the same permission, consent and
  // privacy checks. Off until the owner has piloted it on a signed-in device (docs/antigravity-adapter.md).
  antigravityNativeBridge: false,
  // OpenAI-compatible connections (OpenRouter and the other presets) get STeP tool requests as native function calls,
  // whose arguments the service escapes, instead of JSON the model writes in a step-tool fence (learned from OpenCode).
  // The calls become the same step-tool requests, so every validation, permission and privacy gate is unchanged. Off
  // until a live comparison on the owner's OpenRouter models shows fewer broken requests.
  nativeToolCalls: false,
  // The demo release offers the developer switch on every machine. Each developer must still opt in locally.
  developmentMode: true,
  // A background review after every 10 user turns drafts lessons into the Learning Inbox (proposals only), as Hermes
  // Agent does. Enabled by default; the employee can opt out in the Learning Inbox and IT can deny the feature.
  // Each review costs tokens on the employee's account. Every drafted lesson still needs human confirmation.
  learningReview: true,
  // The Receipt page's OCR trial and measurement tools (local-only reads, a field-by-field report saved as JSON) are
  // for the team running the OCR pilot, not for every employee, so they stay hidden until an administrator turns them on.
  ocrTrial: false,
  // After a chat answer that drew on STeP documents, a second model call checks the answer's statements about STeP
  // against those document excerpts and shows any it cannot find there. On by default so staff see when an answer goes
  // beyond the documents (owner's decision, 2026-10-18); it runs only for answers grounded in STeP documents, so general
  // questions are not slowed. Each check is one more model call; IT can set it to false.
  answerCheck: true,
  // Before a Skill-routed answer or draft is shown, one more model call checks it against the Skill's Output and
  // Guardrails; when something required is missing that the AI can still do, it goes back to work with its tools (at
  // most two rounds, learned from OpenCode's goal judge). Off by default until a live comparison on the owner's
  // models shows it helps; each check is one more model call.
  skillReview: true,
  // When the employee has not picked a reasoning level, a short chat question gets a light level and a large task (a
  // Playbook, plan mode, a long request or many files) a deeper one, within the levels the model offers (electron/effort.ts).
  // The employee's choice always wins. IT can set it to false to always use the model default.
  autoEffort: true,
  // A daily local check of memories, lessons and Skill Packs (expired, duplicated, short-lived, corrected again, failing
  // review) shown as a to-do / doing / done board in the Memory dialog. No model call; it never changes anything itself.
  maintenance: true,
  vault: true,
  googleWorkspace: true,
};
export const DEFAULT_DENIED_COMMANDS = [
  'rm -rf /*',
  'rm -rf ~*',
  'del /s *',
  'rd /s *',
  'format *',
  'mkfs*',
  'shutdown*',
  'reg delete*',
  'Remove-Item * -Recurse*',
  'git push --force*',
  'curl * | sh*',
  'iwr * | iex*',
];

export function defaultPolicy(): Policy {
  return {
    source: 'default',
    features: { ...DEFAULT_FEATURES },
    permission: {
      modes: ['ask', 'acceptEdits', 'plan', 'auto'],
      defaultMode: 'ask',
      pathRules: [],
      deniedCommands: [...DEFAULT_DENIED_COMMANDS],
      rememberApprovals: true,
    },
    hooks: [],
    mcpServers: [],
    prices: {},
    budgets: {},
    pilot: true,
    checks: { authority: false, privacy: false },
    // Owner's call (2026-10-31): the local OCR reads poorly, so receipts go to the employee's own AI by default, after
    // the one-time consent and the ordinary vision/privacy gates. The central receiptCloud service is not a default.
    receiptLocalOnly: false,
    googleWorkspace: {
      clientId: DEFAULT_GOOGLE_CLIENT_ID,
      domains: ['step.cmu.ac.th'],
      services: [...DEFAULT_GOOGLE_SERVICES],
    },
    ...(bundledOrganizationAi() ? { organizationAi: bundledOrganizationAi() } : {}),
  };
}
const bundledOrganizationAi = (): OrganizationAiConfig | undefined =>
  typeof __STEP_ORGANIZATION_AI__ !== 'undefined' && __STEP_ORGANIZATION_AI__ ? { ...__STEP_ORGANIZATION_AI__ } : undefined;

/** Invalid or untrusted policy must not fall back to newly enabled credential/demo capabilities. */
const bundledReceiptCloud = (): ReceiptCloudConfig | undefined =>
  typeof __STEP_RECEIPT_CLOUD__ !== 'undefined' && __STEP_RECEIPT_CLOUD__ ? { ...__STEP_RECEIPT_CLOUD__ } : undefined;

function closedPolicy(): Policy {
  const policy = defaultPolicy();
  // Invalid or untrusted routing must never redirect receipt images to a default recipient.
  policy.features.receiptVision = false;
  policy.features.vault = false;
  policy.credentialStorage = { blockHostExecution: true };
  policy.features.googleWorkspace = false;
  policy.features.developmentMode = false;
  policy.features.learningReview = false;
  policy.features.coordinator = false;
  policy.features.knowledgePackRefresh = false;
  policy.features.localWhisper = false;
  policy.features.voice = false;
  policy.features.dictation = false;
  policy.receiptLocalOnly = true;
  delete policy.googleWorkspace;
  delete policy.knowledgePack;
  // Prompts must not go to a default organization address on the strength of a policy file that failed to parse.
  delete policy.organizationAi;
  return policy;
}

export const policyPath = managedPolicyPath;

// A Google Apps Script web app deployment, on a personal or a Google Workspace domain account.
export const SKILL_SUBMIT_URL = /^https:\/\/script\.google\.com\/(?:a\/macros\/[a-z0-9.-]{1,100}|macros)\/s\/[A-Za-z0-9_-]{20,200}\/exec$/;
// The organization's intake sheet "Feedback & Skill Promoting" (scripts/skill-intake). Built in so the button works
// without a policy on each computer; a policy submitUrl replaces it and features.staffSkills: false turns it off.
export const DEFAULT_SKILL_SUBMIT_URL =
  'https://script.google.com/macros/s/AKfycbxNhKaK8GMqvHKkVW5qV6h_H0ZtGZP9Ch76SzKlal1Z-nKhq3mHE4Lh7SBVoHrgW1yCdg/exec';
/** Where "แจ้งปัญหา / เสนอแนะ" sends under this policy, or undefined when IT turned it off. Same intake as Skills. */
export function feedbackSubmitUrl(policy: Policy): string | undefined {
  if (policy.features.feedback === false) return undefined;
  return policy.skillPacks?.submitUrl || DEFAULT_SKILL_SUBMIT_URL;
}
/** Where "เสนอให้องค์กรใช้" sends a Skill under this policy, or undefined when IT turned staff Skills off. */
export function skillSubmitUrl(policy: Policy): string | undefined {
  if (policy.features.staffSkills === false) return undefined;
  return policy.skillPacks?.submitUrl || DEFAULT_SKILL_SUBMIT_URL;
}
const isObject = (value: unknown): value is Record<string, any> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown, limit: number) => (typeof value === 'string' && value.trim() && value.length <= limit ? value.trim() : '');
const seconds = (value: unknown, fallback: number, max: number) =>
  typeof value === 'number' && Number.isFinite(value) && value >= 1 ? Math.min(Math.round(value), max) : fallback;
const headers = (value: unknown) =>
  isObject(value)
    ? Object.fromEntries(
        Object.entries(value)
          .filter(([k, v]) => /^[A-Za-z0-9-]{1,64}$/.test(k) && typeof v === 'string' && v.length <= 2000)
          .slice(0, 20),
      )
    : {};

/**
 * Reads a policy object. Missing fields retain defaults; invalid definitions reject the complete
 * document, so a typo cannot silently discard a blocking rule while enabling a risky feature.
 */
export function parsePolicy(raw: unknown): { policy: Policy; problems: string[] } {
  const policy = defaultPolicy();
  const problems: string[] = [];
  if (!isObject(raw)) return { policy: closedPolicy(), problems: ['policy is not a JSON object'] };
  policy.source = 'managed';
  if (raw.credentialStorage !== undefined) {
    if (
      !isObject(raw.credentialStorage) ||
      Object.keys(raw.credentialStorage).some(k => !['sharedDevice', 'blockHostExecution'].includes(k)) ||
      !Object.keys(raw.credentialStorage).length ||
      Object.values(raw.credentialStorage).some(value => typeof value !== 'boolean')
    )
      problems.push('credentialStorage fields must be boolean');
    else policy.credentialStorage = { ...raw.credentialStorage };
  }
  if (raw.morningBrief !== undefined) {
    if (
      !isObject(raw.morningBrief) ||
      Object.keys(raw.morningBrief).some(k => k !== 'rememberConsent') ||
      typeof raw.morningBrief.rememberConsent !== 'boolean'
    )
      problems.push('morningBrief.rememberConsent must be boolean');
    else policy.morningBrief = { rememberConsent: raw.morningBrief.rememberConsent };
  }
  if (raw.activeAssistantGateway !== undefined) {
    const address = raw.activeAssistantGateway;
    try {
      if (
        typeof address !== 'string' ||
        address.length > 300 ||
        !/^https:\/\/(?:[a-z\d-]+\.)+[a-z]{2,}(?::[1-9]\d{0,4})?\/gateway\/?$/i.test(address)
      )
        throw new Error('INVALID_ADDRESS');
      policy.activeAssistantGateway = new URL(address).origin + '/gateway';
    } catch {
      problems.push('activeAssistantGateway must be an HTTPS address ending in /gateway');
    }
  }
  if (raw.knowledgePack !== undefined) {
    if (
      !isObject(raw.knowledgePack) ||
      Object.keys(raw.knowledgePack).some(k => !['manifestUrl', 'sha256'].includes(k)) ||
      typeof raw.knowledgePack.manifestUrl !== 'string'
    ) {
      problems.push('invalid knowledgePack configuration');
    } else {
      try {
        const u = new URL(raw.knowledgePack.manifestUrl);
        if (u.protocol !== 'https:' || u.username || u.password || u.hash) throw new Error('invalid');
        const sha = raw.knowledgePack.sha256;
        if (sha !== undefined && (typeof sha !== 'string' || !/^[a-f0-9]{64}$/.test(sha))) throw new Error('invalid');
        policy.knowledgePack = { manifestUrl: u.toString(), ...(sha ? { sha256: sha } : {}) };
      } catch {
        problems.push('knowledgePack requires an HTTPS manifestUrl and optional 64-hex sha256');
      }
    }
  }
  if (raw.receiptLocalOnly !== undefined) {
    if (typeof raw.receiptLocalOnly !== 'boolean') problems.push('receiptLocalOnly must be boolean');
    else policy.receiptLocalOnly = raw.receiptLocalOnly;
  }
  // The organization service (bundled at build time or set here) applies only where managed policy explicitly sets
  // receiptLocalOnly: false, as before; the default sends receipts to the employee's own AI instead.
  if (raw.receiptLocalOnly === false && raw.receiptCloud === undefined && bundledReceiptCloud())
    policy.receiptCloud = bundledReceiptCloud();
  if (raw.receiptCloud === null) delete policy.receiptCloud;
  else if (raw.receiptCloud !== undefined) {
    const cloud = parseReceiptCloudConfig(raw.receiptCloud);
    if (cloud) policy.receiptCloud = cloud;
    else {
      problems.push('receiptCloud requires an HTTPS service origin and a Gemini model, with no credentials');
    }
  }
  if (raw.receiptLocalOnly !== false) delete policy.receiptCloud;
  if (raw.organizationAi === null) delete policy.organizationAi;
  else if (raw.organizationAi !== undefined) {
    const organizationAi = parseOrganizationAiConfig(raw.organizationAi);
    if (organizationAi) policy.organizationAi = organizationAi;
    else problems.push('organizationAi requires an HTTPS gateway address with no credentials, port or query');
  }
  if (raw.googleWorkspace === null) delete policy.googleWorkspace;
  else if (raw.googleWorkspace !== undefined) {
    const g = raw.googleWorkspace;
    if (
      !isObject(g) ||
      Object.keys(g).some(k => !['clientId', 'domains', 'services'].includes(k)) ||
      typeof g.clientId !== 'string' ||
      !/^[A-Za-z0-9_-]{5,200}\.apps\.googleusercontent\.com$/.test(g.clientId) ||
      !Array.isArray(g.domains) ||
      !g.domains.length ||
      g.domains.length > 20 ||
      g.domains.some((d: unknown) => typeof d !== 'string' || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(d)) ||
      !Array.isArray(g.services) ||
      !g.services.length ||
      g.services.length > Object.keys(GOOGLE_SERVICES).length ||
      g.services.some((s: unknown) => typeof s !== 'string' || !Object.hasOwn(GOOGLE_SERVICES, s))
    )
      problems.push('googleWorkspace requires a Desktop OAuth clientId, verified domains and allowed service names');
    else
      policy.googleWorkspace = {
        clientId: g.clientId,
        domains: [...new Set<string>(g.domains)],
        // Service access is chosen by each employee in Google consent. Accept legacy lists for upgrades,
        // but do not require an administrator to expand a device's service allowlist.
        services: [...DEFAULT_GOOGLE_SERVICES],
      };
  }
  if (raw.pilot !== undefined) {
    if (typeof raw.pilot !== 'boolean') problems.push('pilot must be true or false');
    else policy.pilot = raw.pilot;
  }
  if (raw.developmentPasscodeSha256 !== undefined) {
    if (typeof raw.developmentPasscodeSha256 !== 'string' || !/^[a-fA-F0-9]{64}$/.test(raw.developmentPasscodeSha256))
      problems.push('developmentPasscodeSha256 must be a 64-character SHA-256 hex digest');
    else policy.developmentPasscodeSha256 = raw.developmentPasscodeSha256.toLowerCase();
  }
  if (raw.checks !== undefined) {
    if (
      !isObject(raw.checks) ||
      Object.keys(raw.checks).some(k => !['authority', 'privacy'].includes(k)) ||
      Object.values(raw.checks).some(v => typeof v !== 'boolean')
    )
      problems.push('checks must be an object with boolean authority and privacy');
    else policy.checks = { ...policy.checks, ...raw.checks };
  }
  if (raw.transmissionConsent !== undefined) {
    if (
      !isObject(raw.transmissionConsent) ||
      Object.keys(raw.transmissionConsent).some(k => k !== 'allowRunScope') ||
      typeof raw.transmissionConsent.allowRunScope !== 'boolean'
    )
      problems.push('invalid transmission consent policy');
    else policy.transmissionConsent = { allowRunScope: raw.transmissionConsent.allowRunScope };
  }
  if (raw.skillPacks !== undefined) {
    if (
      !isObject(raw.skillPacks) ||
      Object.keys(raw.skillPacks).some(k => !['approvedDigests', 'submitUrl'].includes(k)) ||
      (raw.skillPacks.approvedDigests === undefined && raw.skillPacks.submitUrl === undefined) ||
      (raw.skillPacks.approvedDigests !== undefined &&
        (!Array.isArray(raw.skillPacks.approvedDigests) ||
          raw.skillPacks.approvedDigests.length > 100 ||
          raw.skillPacks.approvedDigests.some((d: unknown) => typeof d !== 'string' || !/^[a-f0-9]{64}$/.test(d)))) ||
      (raw.skillPacks.submitUrl !== undefined && !SKILL_SUBMIT_URL.test(String(raw.skillPacks.submitUrl)))
    )
      problems.push('invalid Skill Pack approvals');
    else
      policy.skillPacks = {
        approvedDigests: [...new Set<string>(raw.skillPacks.approvedDigests || [])],
        ...(raw.skillPacks.submitUrl ? { submitUrl: raw.skillPacks.submitUrl } : {}),
      };
  }
  if (raw.providers !== undefined) {
    if (!isObject(raw.providers) || Object.keys(raw.providers).some(k => !['compatible', 'copilot'].includes(k)))
      problems.push('invalid providers');
    else {
      const compatible: NonNullable<Policy['providers']>['compatible'] = [];
      if (raw.providers.compatible !== undefined && (!Array.isArray(raw.providers.compatible) || raw.providers.compatible.length > 30))
        problems.push('invalid compatible profiles');
      else
        for (const p of raw.providers.compatible || []) {
          try {
            if (
              !isObject(p) ||
              Object.keys(p).some(k => !['name', 'baseUrl', 'protocol'].includes(k)) ||
              !text(p.name, 120) ||
              !text(p.baseUrl, 2000) ||
              !['openai', 'anthropic'].includes(p.protocol)
            )
              throw new Error('invalid');
            providerEndpoint(p.baseUrl, p.protocol);
            compatible.push({ name: p.name, baseUrl: p.baseUrl, protocol: p.protocol });
          } catch {
            problems.push('invalid compatible profile');
          }
        }
      let copilot: { clientId: string } | undefined;
      if (raw.providers.copilot !== undefined) {
        const p = raw.providers.copilot;
        if (!isObject(p) || Object.keys(p).some(k => k !== 'clientId') || !/^[a-zA-Z0-9_-]{8,80}$/.test(p.clientId))
          problems.push('invalid Copilot client id');
        else copilot = { clientId: p.clientId };
      }
      policy.providers = { compatible, ...(copilot ? { copilot } : {}) };
    }
  }
  if (raw.voice !== undefined) {
    if (!isObject(raw.voice) || Object.keys(raw.voice).some(k => k !== 'components') || !isObject(raw.voice.components))
      problems.push('invalid voice components');
    else {
      const components: NonNullable<Policy['voice']>['components'] = {};
      for (const [platform, spec] of Object.entries(raw.voice.components)) {
        try {
          if (
            !/^(win32|darwin|linux)-(x64|arm64)$/.test(platform) ||
            !isObject(spec) ||
            Object.keys(spec).some(k => !['runtime', 'model'].includes(k))
          )
            throw new Error('invalid');
          for (const a of [spec.runtime, spec.model]) {
            if (!isObject(a) || Object.keys(a).some(k => !['url', 'sha256'].includes(k)) || !/^[a-f0-9]{64}$/.test(a.sha256))
              throw new Error('invalid');
            const url = new URL(a.url);
            if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.search) throw new Error('invalid');
          }
          components[platform] = spec as any;
        } catch {
          problems.push('invalid voice artifact');
        }
      }
      policy.voice = { components };
    }
  }

  if (raw.sandbox !== undefined) {
    if (
      !isObject(raw.sandbox) ||
      Object.keys(raw.sandbox).some(k => k !== 'image') ||
      typeof raw.sandbox.image !== 'string' ||
      !/^[a-z0-9][a-z0-9._/:\-]*@sha256:[a-f0-9]{64}$/.test(raw.sandbox.image)
    )
      problems.push('sandbox requires a digest-pinned image');
    else policy.sandbox = { image: raw.sandbox.image };
  }
  if (raw.memory !== undefined) {
    if (!isObject(raw.memory) || Object.keys(raw.memory).some(k => k !== 'teamDirectories') || !isObject(raw.memory.teamDirectories))
      problems.push('invalid memory configuration');
    else {
      const directories: Record<string, string> = {};
      for (const [team, path] of Object.entries(raw.memory.teamDirectories)) {
        if (!/^[a-z][a-z0-9-]{0,40}$/.test(team) || typeof path !== 'string' || path.length > 2000 || !isAbsolute(path))
          problems.push('invalid team memory directory');
        else directories[team] = path;
      }
      policy.memory = { teamDirectories: directories };
    }
  }
  if (raw.network !== undefined) {
    if (!isObject(raw.network) || Object.keys(raw.network).some(k => !['proxyUrl', 'privateHosts'].includes(k)))
      problems.push('invalid network configuration');
    else if (raw.network.privateHosts !== undefined) {
      const hosts = raw.network.privateHosts;
      if (
        !Array.isArray(hosts) ||
        hosts.length > 50 ||
        hosts.some((h: unknown) => typeof h !== 'string' || !/^[a-z0-9.-]{1,253}$/i.test(h) || h.startsWith('.'))
      )
        problems.push('invalid network privateHosts');
      else policy.network = { ...policy.network, privateHosts: hosts.map((h: string) => h.toLowerCase()) };
    }
    if (isObject(raw.network) && raw.network.proxyUrl !== undefined) {
      try {
        const url = new URL(raw.network.proxyUrl);
        if (
          typeof raw.network.proxyUrl !== 'string' ||
          raw.network.proxyUrl.length > 2000 ||
          !['http:', 'https:'].includes(url.protocol) ||
          url.username ||
          url.password ||
          url.pathname !== '/' ||
          url.search ||
          url.hash
        )
          throw new Error();
        policy.network = { ...policy.network, proxyUrl: url.href };
      } catch {
        problems.push('invalid network proxyUrl');
      }
    }
  }
  if (raw.features !== undefined) {
    if (!isObject(raw.features)) problems.push('features must be an object');
    else {
      for (const [name, value] of Object.entries(raw.features)) {
        if (!(FEATURES as readonly string[]).includes(name)) problems.push(`unknown feature ${name}`);
        else if (typeof value !== 'boolean') problems.push(`feature ${name} must be true or false`);
        else policy.features[name as Feature] = value;
      }
      // A managed policy that explicitly disabled microphone dictation keeps that decision on upgrade.
      if (raw.features.voice === false && raw.features.dictation === undefined) policy.features.dictation = false;
    }
  }
  const permission = raw.permission;
  if (permission !== undefined) {
    if (!isObject(permission)) problems.push('permission must be an object');
    else {
      if (permission.modes !== undefined) {
        const modes = Array.isArray(permission.modes)
          ? permission.modes.filter((m: unknown) => PERMISSION_MODES.includes(m as PermissionMode))
          : [];
        if (!modes.length || modes.length !== permission.modes.length)
          problems.push('permission.modes must list ask, acceptEdits, plan or auto');
        else policy.permission.modes = [...new Set(modes as PermissionMode[])];
      }
      if (permission.defaultMode !== undefined) {
        if (!PERMISSION_MODES.includes(permission.defaultMode))
          problems.push('permission.defaultMode must be ask, acceptEdits, plan or auto');
        else policy.permission.defaultMode = permission.defaultMode;
      }
      if (permission.pathRules !== undefined) {
        if (!Array.isArray(permission.pathRules)) problems.push('permission.pathRules must be a list');
        else if (permission.pathRules.length > 200) problems.push('pathRules exceeds 200 entries');
        if (Array.isArray(permission.pathRules))
          for (const rule of permission.pathRules.slice(0, 200)) {
            const pattern = text(rule?.pattern, 500);
            if (!pattern || typeof rule?.allow !== 'boolean') problems.push('each path rule needs pattern and allow');
            else policy.permission.pathRules.push({ pattern, allow: rule.allow });
          }
      }
      if (permission.rememberApprovals !== undefined) {
        if (typeof permission.rememberApprovals !== 'boolean') problems.push('permission.rememberApprovals must be true or false');
        else policy.permission.rememberApprovals = permission.rememberApprovals;
      }
      if (permission.deniedCommands !== undefined) {
        if (!Array.isArray(permission.deniedCommands)) problems.push('permission.deniedCommands must be a list');
        else {
          const extra = permission.deniedCommands.map((c: unknown) => text(c, 500)).filter(Boolean);
          if (extra.length > 200) problems.push('deniedCommands exceeds 200 entries');
          if (extra.length !== permission.deniedCommands.length) problems.push('deniedCommands contains invalid entries');
          policy.permission.deniedCommands = [...new Set([...DEFAULT_DENIED_COMMANDS, ...extra])];
        }
      }
      if (permission.allowedCommands !== undefined) {
        if (!Array.isArray(permission.allowedCommands)) problems.push('permission.allowedCommands must be a list');
        else {
          const allowed = permission.allowedCommands.map((c: unknown) => text(c, 500)).filter(c => Boolean(c) && !/[;&|<>`$\r\n]/.test(c));
          if (allowed.length > 200) problems.push('allowedCommands exceeds 200 entries');
          if (allowed.length !== permission.allowedCommands.length) problems.push('allowedCommands contains invalid entries');
          else policy.permission.allowedCommands = [...new Set(allowed)];
        }
      }
      if (permission.allowedDomains !== undefined) {
        if (!Array.isArray(permission.allowedDomains)) problems.push('permission.allowedDomains must be a list');
        else {
          const domains = permission.allowedDomains
            .map((d: unknown) => text(d, 253).toLowerCase())
            .filter(d => Boolean(d) && /^[a-z0-9.-]{1,253}$/.test(d) && !d.startsWith('.') && !d.endsWith('.'));
          if (domains.length > 200) problems.push('allowedDomains exceeds 200 entries');
          if (domains.length !== permission.allowedDomains.length) problems.push('allowedDomains contains invalid entries');
          else policy.permission.allowedDomains = [...new Set(domains)];
        }
      }
    }
  }
  // "auto" exists only where the organization turned it on.
  if (!policy.features.autoMode) policy.permission.modes = policy.permission.modes.filter(m => m !== 'auto');
  if (!policy.permission.modes.length) policy.permission.modes = ['ask'];
  if (!policy.permission.modes.includes(policy.permission.defaultMode)) policy.permission.defaultMode = policy.permission.modes[0];

  if (raw.hooks !== undefined) {
    if (!Array.isArray(raw.hooks)) problems.push('hooks must be a list');
    else {
      if (raw.hooks.length > 50) problems.push('hooks exceeds 50 definitions');
      for (const hook of raw.hooks.slice(0, 50)) {
        const event = HOOK_EVENTS.includes(hook?.event) ? (hook.event as HookEvent) : undefined;
        const common = {
          event: event!,
          matcher: text(hook?.matcher, 200) || undefined,
          timeoutSeconds: seconds(hook?.timeoutSeconds, 30, 600),
          blockOnFailure: (hook?.blockOnFailure ?? hook?.block_on_failure) !== false,
          priority: typeof hook?.priority === 'number' && Number.isFinite(hook.priority) ? hook.priority : 0,
        };
        if (hook?.matcher !== undefined && !text(hook.matcher, 200)) problems.push('hook matcher must be a bounded glob');
        if (
          hook?.timeoutSeconds !== undefined &&
          (typeof hook.timeoutSeconds !== 'number' || !Number.isFinite(hook.timeoutSeconds) || hook.timeoutSeconds < 1)
        )
          problems.push('hook timeoutSeconds must be positive');
        if (hook?.blockOnFailure !== undefined && typeof hook.blockOnFailure !== 'boolean') problems.push('blockOnFailure must be boolean');
        if (hook?.block_on_failure !== undefined && typeof hook.block_on_failure !== 'boolean')
          problems.push('block_on_failure must be boolean');
        if (!event) problems.push('each hook needs a known event');
        else if (hook.type === 'prompt' && text(hook.prompt, 4000))
          policy.hooks.push({ type: 'prompt', prompt: text(hook.prompt, 4000), ...common });
        else if (hook.type === 'command' && text(hook.command, 4000))
          policy.hooks.push({ type: 'command', command: text(hook.command, 4000), ...common });
        else if (hook.type === 'http' && /^https?:\/\//i.test(text(hook.url, 2000)))
          policy.hooks.push({ type: 'http', url: text(hook.url, 2000), headers: headers(hook.headers), ...common });
        else problems.push(`hook for ${event} needs a valid command, http or prompt definition`);
      }
    }
  }
  if (raw.mcpServers !== undefined) {
    if (!Array.isArray(raw.mcpServers)) problems.push('mcpServers must be a list');
    else {
      if (raw.mcpServers.length > 20) problems.push('mcpServers exceeds 20 definitions');
      for (const server of raw.mcpServers.slice(0, 20)) {
        const name = text(server?.name, 60);
        const profile = server?.profile === 'google-workspace' ? { profile: 'google-workspace' as const } : {};
        if (server?.profile !== undefined && server.profile !== 'google-workspace') problems.push('unsupported MCP server profile');
        if (!name || !/^[\w-]+$/.test(name)) problems.push('each MCP server needs a simple name');
        else if (policy.mcpServers.some(s => s.name === name)) problems.push('duplicate MCP server name');
        else if (server.transport === 'stdio' && text(server.command, 1000))
          policy.mcpServers.push({
            name,
            ...profile,
            transport: 'stdio',
            command: text(server.command, 1000),
            args: Array.isArray(server.args) ? server.args.map((a: unknown) => String(a).slice(0, 1000)).slice(0, 50) : [],
          });
        else if (server.transport === 'http' && /^https?:\/\//i.test(text(server.url, 2000)))
          policy.mcpServers.push({ name, ...profile, transport: 'http', url: text(server.url, 2000), headers: headers(server.headers) });
        else problems.push(`MCP server ${name} needs transport stdio (with command) or http (with url)`);
      }
    }
  }
  if (raw.prices !== undefined) {
    if (!isObject(raw.prices)) problems.push('prices must be an object');
    else
      for (const [model, price] of Object.entries(raw.prices).slice(0, 200)) {
        if (
          isObject(price) &&
          typeof price.input === 'number' &&
          typeof price.output === 'number' &&
          Number.isFinite(price.input) &&
          Number.isFinite(price.output) &&
          price.input >= 0 &&
          price.output >= 0
        ) {
          const rates: Policy['prices'][string] = { input: price.input, output: price.output };
          for (const field of ['cachedInput', 'cacheWriteInput'] as const) {
            if (price[field] === undefined) continue;
            if (typeof price[field] !== 'number' || !Number.isFinite(price[field]) || price[field] < 0)
              problems.push(`price for ${model} has invalid ${field}`);
            else rates[field] = price[field];
          }
          policy.prices[model.slice(0, 120)] = rates;
        } else problems.push(`price for ${model} needs input and output per million tokens`);
      }
  }
  if (raw.modelLimits !== undefined) {
    if (!isObject(raw.modelLimits)) problems.push('modelLimits must be an object');
    else {
      policy.modelLimits = {};
      for (const [model, limits] of Object.entries(raw.modelLimits).slice(0, 200)) {
        if (!isObject(limits)) {
          problems.push(`modelLimits for ${model} must be an object`);
          continue;
        }
        const valid: NonNullable<Policy['modelLimits']>[string] = {};
        for (const [field, minimum, maximum] of [
          ['contextWindow', MIN_CONTEXT_WINDOW, 2_000_000],
          ['maxOutputTokens', 1, 65536],
        ] as const) {
          if (limits[field] === undefined) continue;
          if (!Number.isSafeInteger(limits[field]) || limits[field] < minimum || limits[field] > maximum)
            problems.push(`modelLimits for ${model} has invalid ${field}`);
          else valid[field] = limits[field];
        }
        if (limits.promptCaching !== undefined) {
          if (!['off', 'anthropic-ephemeral', 'gemini-explicit'].includes(limits.promptCaching))
            problems.push(`modelLimits for ${model} has invalid promptCaching`);
          else valid.promptCaching = limits.promptCaching;
        }
        // An answer allowance above half the window leaves too little room for the rules and the request.
        if (valid.contextWindow && valid.maxOutputTokens && valid.maxOutputTokens >= valid.contextWindow / 2)
          problems.push(`modelLimits for ${model} needs maxOutputTokens below half of contextWindow`);
        policy.modelLimits[model.slice(0, 160)] = valid;
      }
    }
  }
  if (raw.budgets !== undefined) {
    if (!isObject(raw.budgets)) problems.push('budgets must be an object');
    else {
      if (typeof raw.budgets.dailyTokens === 'number' && Number.isFinite(raw.budgets.dailyTokens) && raw.budgets.dailyTokens > 0)
        policy.budgets.dailyTokens = raw.budgets.dailyTokens;
      else if (raw.budgets.dailyTokens !== undefined) problems.push('dailyTokens must be positive');
      if (typeof raw.budgets.monthlyCostUsd === 'number' && Number.isFinite(raw.budgets.monthlyCostUsd) && raw.budgets.monthlyCostUsd > 0)
        policy.budgets.monthlyCostUsd = raw.budgets.monthlyCostUsd;
      else if (raw.budgets.monthlyCostUsd !== undefined) problems.push('monthlyCostUsd must be positive');
    }
  }
  // Reject the entire document: ignoring a malformed blocking rule could grant unintended access.
  return { policy: problems.length ? closedPolicy() : policy, problems };
}

/** Check the file and its directory; a writable directory can replace an otherwise protected file. */
export const trustedPolicyPath = trustedManagedPolicyPath;

/** Reads the managed policy file. A missing file is the normal default; an unreadable one keeps safe defaults. */
export function loadPolicy(path = policyPath(), trusted = trustedPolicyPath): { policy: Policy; problems: string[]; path: string } {
  if (!existsSync(path)) return { policy: defaultPolicy(), problems: [], path };
  try {
    if (!trusted(path))
      return { policy: closedPolicy(), problems: ['policy file or directory is not administrator-managed; using safe defaults'], path };
    if (lstatSync(path).size > 256_000) throw new Error('POLICY_LIMIT');
    const raw = JSON.parse(readFileSync(path, 'utf8'));
    return { ...parsePolicy(raw), path };
  } catch {
    return { policy: closedPolicy(), problems: ['policy file is not valid JSON; using safe defaults'], path };
  }
}
