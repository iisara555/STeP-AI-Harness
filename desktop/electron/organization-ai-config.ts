// "AI ขององค์กร": the organization's AI gateway (STeP-AI-Webapp `npm run ai-gateway`), which holds the organization's
// OpenRouter key on its server. Desktop sends the employee's organization Google ID token instead of a key, so no AI
// key is ever on an employee's computer. Public routing only: no credential, query or redirect can enter here.
export type OrganizationAiConfig = { url: string };

/** The gateway's base address (HTTPS, optional path such as /ai), without a trailing slash; undefined if unsafe. */
export function parseOrganizationAiConfig(value: unknown): OrganizationAiConfig | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const v = value as Record<string, unknown>;
  if (Object.keys(v).some(k => k !== 'url') || typeof v.url !== 'string' || v.url.length > 300) return undefined;
  // Dot segments and backslashes would be normalized away by URL; an address that needs normalizing is refused.
  if (/\.\.|\\|\/\.\//.test(v.url)) return undefined;
  try {
    const url = new URL(v.url);
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      url.search ||
      url.hash ||
      !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(url.hostname) ||
      !/^(\/[a-z0-9_-]{1,40}){0,3}\/?$/i.test(url.pathname)
    )
      return undefined;
    return { url: (url.origin + url.pathname).replace(/\/$/, '') };
  } catch {
    return undefined;
  }
}

/** The OpenAI-compatible base URL Desktop's compatible transport appends /chat/completions and /models to. */
export const organizationAiBaseUrl = (config: OrganizationAiConfig) => config.url + '/v1';

/** The gateway model name for official documents (docs/organization-ai.md); used only when the gateway lists it. */
export const ORGANIZATION_DOCUMENT_MODEL = 'step-long';
/**
 * The answer allowance asked of the organization's document model. Without it the compatible transport asks for its
 * 8,192-token default, which cut long drafts (and a reasoning model's thinking counts toward it). The organization's
 * AI gateway still caps every answer at the limit in its own settings file.
 */
export const ORGANIZATION_DOCUMENT_OUTPUT_TOKENS = 32_000;
/** Skills whose output is an official document read outside the team: TOR, government letters, decision memos. */
const OFFICIAL_DOCUMENT_SKILLS = new Set(['tor-government-writing', 'tor-review', 'thai-official-documents', 'decision-memo']);

/**
 * On "AI ขององค์กร", official-document work (a document form, or one of the Skills above) runs on the organization's
 * document model, so staff get the stronger model without picking it. A model the person chose for this task is kept.
 */
export function organizationDocumentModel(
  connection: { preset?: string; model: string; models?: { id: string }[] },
  task: { chosenModel?: string; drafting: boolean; skill?: string },
): string | undefined {
  if (connection.preset !== 'organization' || task.chosenModel) return undefined;
  if (!task.drafting && !(task.skill && OFFICIAL_DOCUMENT_SKILLS.has(task.skill))) return undefined;
  if (connection.model === ORGANIZATION_DOCUMENT_MODEL) return undefined;
  return connection.models?.some(m => m.id === ORGANIZATION_DOCUMENT_MODEL) ? ORGANIZATION_DOCUMENT_MODEL : undefined;
}

/**
 * On "AI ขององค์กร", the document model answers up to ORGANIZATION_DOCUMENT_OUTPUT_TOKENS unless an administrator set
 * modelLimits.maxOutputTokens for it.
 */
export function organizationOutputLimit(connection: { preset?: string; model: string; maxOutputTokens?: number }): number | undefined {
  if (connection.preset !== 'organization' || connection.model !== ORGANIZATION_DOCUMENT_MODEL) return undefined;
  return connection.maxOutputTokens === undefined ? ORGANIZATION_DOCUMENT_OUTPUT_TOKENS : undefined;
}
