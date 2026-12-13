import { readFile } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listFilesRecursive, pathExists } from '../utils/file-ops.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const PACKAGE_ROOT = resolve(__dirname, '../../');

/**
 * Parse roles.yaml without external dependencies
 * @param {string} yamlText 
 * @returns {Array<{id: string, description: string, skills: string[], knowledge: string[]}>}
 */
export function parseRolesYaml(yamlText) {
  const lines = yamlText.split(/\r?\n/);
  const roles = [];
  let current = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const idMatch = line.match(/^ {2}- id:\s*([a-z0-9_-]+)/);
    if (idMatch) {
      if (current) roles.push(current);
      current = { id: idMatch[1], description: '', skills: [], knowledge: [] };
      continue;
    }

    if (!current) continue;

    const descMatch = line.match(/^ {4}description:\s*(.+)/);
    if (descMatch) {
      current.description = descMatch[1].trim();
      continue;
    }

    const skillsMatch = line.match(/^ {6}skills:\s*\[(.*?)\]/);
    if (skillsMatch) {
      current.skills = skillsMatch[1].split(',').map((s) => s.trim()).filter(Boolean);
      continue;
    }

    const knowledgeMatch = line.match(/^ {6}knowledge:\s*\[(.*?)\]/);
    if (knowledgeMatch) {
      current.knowledge = knowledgeMatch[1].split(',').map((s) => s.trim()).filter(Boolean);
      continue;
    }
  }

  if (current) roles.push(current);
  return roles;
}

/**
 * Load all roles from manifest/roles.yaml
 */
export async function getAvailableRoles() {
  const rolesPath = join(PACKAGE_ROOT, 'manifest', 'roles.yaml');
  const content = await readFile(rolesPath, 'utf-8');
  return parseRolesYaml(content);
}

/**
 * Resolve all files for a specific role
 * @param {string} roleId 
 * @returns {Promise<{
 *   role: { id: string, description: string, skills: string[], knowledge: string[] },
 *   files: Array<{ relativePath: string, sourcePath: string, type: 'skill'|'rule'|'doc' }>
 * }>}
 */
export async function resolveRoleFiles(roleId) {
  const roles = await getAvailableRoles();
  const role = roles.find((r) => r.id.toLowerCase() === roleId.toLowerCase());

  if (!role) {
    const available = roles.map((r) => r.id).join(', ');
    throw new Error(`Unknown role '${roleId}'. Available roles: ${available}`);
  }

  const files = [];

  // 1. Resolve skills for this role
  for (const group of role.skills) {
    const groupDir = join(PACKAGE_ROOT, 'skills', group);
    if (await pathExists(groupDir)) {
      const relFiles = await listFilesRecursive(groupDir);
      for (const rel of relFiles) {
        files.push({
          relativePath: `skills/${group}/${rel}`,
          sourcePath: join(groupDir, rel),
          type: 'skill',
        });
      }
    }
  }

  // 2. Resolve approved rules
  const rulesDir = join(PACKAGE_ROOT, 'rules');
  if (await pathExists(rulesDir)) {
    const relRules = await listFilesRecursive(rulesDir);
    for (const rel of relRules) {
      files.push({
        relativePath: `rules/${rel}`,
        sourcePath: join(rulesDir, rel),
        type: 'rule',
      });
    }
  }

  // 3. Resolve safe docs
  const safeDocs = [
    'methods/intelligence/thai-context-and-intent.md',
    'methods/intelligence/thai-decision-and-action.md',
    'methods/creative/README.md',
    'methods/creative/creative-thinking.md',
    'methods/creative/outcome-driven-thinking.md',
    'methods/creative/zero-budget-differentiation.md',
    'methods/creative/humanizer-and-copy-gates.md',
    'methods/creative/visual-taste-and-hierarchy.md',
    'methods/creative/stakeholder-interrogation.md',
    'methods/creative/authentic-storytelling.md',
    'methods/creative/creative-questioning.md',
    'methods/creative/human-insight-discovery.md',
    'methods/creative/idea-selection-framework.md',
    'methods/creative/brand-loyalty-and-community.md',
    'methods/creative/creative-taste-training.md',
    'knowledge/step-context.md',
    'knowledge/step-public-profile.md',
    'knowledge/step-executive-board.md',
    'knowledge/project-code-scheme.md',
    'knowledge/receipt-buyer-identity.md',
    'roles-and-ownership.md',
    'knowledge-policy.md',
    'privacy-preflight.md',
    'knowledge/teams.md',
    'step-router.md',
    'knowledge/hr-personnel-welfare-index.md',
    'knowledge/career-path-index.md',
    'knowledge/hr-service-channels.md',
    'knowledge/cc-iso-document-register.md',
    'knowledge/afp-operational-circulars.md',
    'knowledge/afp-category-a.md',
    'knowledge/afp-bv-travel-reason.md',
    'third-party-methods.md',
    'document-coauthoring.md',
    'google-workspace-connector.md',
    'tool-usability-eval.md',
    'office-workflows.md',
    'event-run-of-show.md',
    'spreadsheet-run-of-show.md',
    'thai-data-formatting.md',
    'thai-skill-connections.md',
    'third-party-notices/claude-thai-skills-MIT.txt',
    'knowledge/mis-iso-document-register.md',
    'knowledge/qms-working-master-list.md',
    'knowledge/qms-working-reference.md',
    'knowledge/afp-regulation-hierarchy.md',
    'skill-authoring-standard.md',
    'knowledge/facility-equipment-index.md',
    'knowledge/qm-qm-001.md',
    'knowledge/mis-master-lists.md',
    'knowledge/qp-af-001.md',
    'knowledge/qp-af-002.md',
    'knowledge/qp-af-003.md',
    'knowledge/qp-af-004.md',
    'knowledge/qp-dc-001.md',
    'knowledge/qp-dc-002.md',
    'knowledge/qp-qm-001.md',
    'knowledge/qp-qm-002.md',
    'knowledge/qp-qm-003.md',
    'knowledge/qp-qm-004.md',
    'knowledge/qp-qs-001.md',
    'knowledge/qp-qs-002.md',
  ];
  for (const doc of safeDocs) {
    const docPath = join(PACKAGE_ROOT, 'docs', doc);
    if (await pathExists(docPath)) {
      files.push({
        relativePath: `docs/${doc}`,
        sourcePath: docPath,
        type: 'doc',
      });
    }
  }

  return { role, files };
}

/**
 * Parse teams.yaml without external dependencies
 * @param {string} yamlText 
 * @returns {Array<{
 *   id: string,
 *   name: string,
 *   nameEn: string,
 *   description: string,
 *   clusterId: string,
 *   clusterName: string,
 *   clusterRouter: string,
 *   skills: string[],
 *   starterPrompts: string[],
 *   paths: string[]
 * }>}
 */
export function parseTeamsYaml(yamlText) {
  const lines = yamlText.split(/\r?\n/);
  const teams = [];
  let currentCluster = { id: '', name: '', router: '' };
  let currentTeam = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    // Cluster header (starts with 2 spaces)
    const clusterIdMatch = line.match(/^ {2}- id:\s*([a-z0-9_-]+)/);
    if (clusterIdMatch && !line.startsWith('      - id:')) {
      if (currentTeam) teams.push(currentTeam);
      currentTeam = null;
      currentCluster = { id: clusterIdMatch[1], name: '', router: '' };
      continue;
    }
    const clusterNameMatch = line.match(/^ {4}name:\s*(.+)/);
    if (clusterNameMatch && !currentTeam) {
      currentCluster.name = clusterNameMatch[1].trim();
      continue;
    }
    const clusterRouterMatch = line.match(/^ {4}router:\s*(.+)/);
    if (clusterRouterMatch && !currentTeam) {
      currentCluster.router = clusterRouterMatch[1].trim();
      continue;
    }

    // Team header (starts with 6 spaces)
    const teamIdMatch = line.match(/^ {6}- id:\s*([a-z0-9_-]+)/);
    if (teamIdMatch) {
      if (currentTeam) teams.push(currentTeam);
      currentTeam = {
        id: teamIdMatch[1],
        name: '',
        nameEn: '',
        description: '',
        clusterId: currentCluster.id,
        clusterName: currentCluster.name,
        clusterRouter: currentCluster.router,
        skills: [],
        paths: [],
        starterPrompts: [],
      };
      continue;
    }

    if (!currentTeam) continue;

    const nameMatch = line.match(/^ {8}name:\s*(.+)/);
    if (nameMatch) {
      currentTeam.name = nameMatch[1].trim();
      continue;
    }

    const nameEnMatch = line.match(/^ {8}nameEn:\s*(.+)/);
    if (nameEnMatch) {
      currentTeam.nameEn = nameEnMatch[1].trim();
      continue;
    }

    const descMatch = line.match(/^ {8}description:\s*(.+)/);
    if (descMatch) {
      currentTeam.description = descMatch[1].trim();
      continue;
    }
    const starterPromptsMatch = line.match(/^ {8}starterPrompts:\s*\[(.*?)\]/);
    if (starterPromptsMatch) {
      currentTeam.starterPrompts = starterPromptsMatch[1]
        .split(',')
        .map((p) => p.trim().replace(/^['"]|['"]$/g, ''))
        .filter(Boolean);
      continue;
    }

    const skillsMatch = line.match(/^ {8}skills:\s*\[(.*?)\]/);
    if (skillsMatch) {
      currentTeam.skills = skillsMatch[1].split(',').map((s) => s.trim()).filter(Boolean);
      continue;
    }

    const pathsMatch = line.match(/^ {8}paths:\s*\[(.*?)\]/);
    if (pathsMatch) {
      currentTeam.paths = pathsMatch[1].split(',').map((p) => p.trim().replace(/['"]/g, '')).filter(Boolean);
      continue;
    }
  }

  if (currentTeam) teams.push(currentTeam);
  return teams;
}

/**
 * Load all 22 teams from manifest/teams.yaml
 */
export async function getAvailableTeams() {
  const teamsPath = join(PACKAGE_ROOT, 'manifest', 'teams.yaml');
  const content = await readFile(teamsPath, 'utf-8');
  return parseTeamsYaml(content);
}

/**
 * Parse Router team eligibility without loading Skill bodies.
 * Router Registry is the source of truth for which teams should see each
 * user-facing Skill. Directory namespaces are organization only, not scope.
 */
export function parseRouterTeamEligibility(yamlText) {
  const lines = yamlText.split(/\r?\n/);
  const entries = [];
  let current = null;

  for (const line of lines) {
    const nameMatch = line.match(/^ {2}- name:\s*([a-z0-9-]+)/);
    if (nameMatch) {
      current = {
        name: nameMatch[1],
        primary: [],
        consumers: [],
      };
      entries.push(current);
      continue;
    }
    if (!current) continue;

    const primaryMatch = line.match(/^ {6}primary:\s*\[(.*?)\]/);
    if (primaryMatch) {
      current.primary = primaryMatch[1]
        .split(',')
        .map((item) => item.trim().replace(/^['"]|['"]$/g, ''))
        .filter(Boolean);
      continue;
    }

    const consumerMatch = line.match(/^ {6}consumers:\s*\[(.*?)\]/);
    if (consumerMatch) {
      current.consumers = consumerMatch[1]
        .split(',')
        .map((item) => item.trim().replace(/^['"]|['"]$/g, ''))
        .filter(Boolean);
    }
  }

  return entries;
}

/**
 * Parse Skill Registry paths: Skill ID -> canonical SKILL.md path.
 */
export function parseSkillRegistryPaths(yamlText) {
  const lines = yamlText.split(/\r?\n/);
  const paths = new Map();
  let current = '';

  for (const line of lines) {
    const keyMatch = line.match(/^ {2}([a-z0-9-]+):\s*$/);
    if (keyMatch) {
      current = keyMatch[1];
      continue;
    }
    if (!current) continue;

    const pathMatch = line.match(/^ {4}path:\s*(skills\/[^\s]+\/SKILL\.md)\s*$/);
    if (pathMatch) paths.set(current, pathMatch[1]);
  }

  return paths;
}

/**
 * Resolve canonical Skill paths for a team using Router Registry eligibility.
 * step-router is system infrastructure and is always included.
 */
export async function resolveTeamSkillPaths(teamCode) {
  const normalizedTeam = String(teamCode || '').toLowerCase().trim();
  const [routerText, registryText] = await Promise.all([
    readFile(join(PACKAGE_ROOT, 'manifest', 'router-index.yaml'), 'utf-8'),
    readFile(join(PACKAGE_ROOT, 'manifest', 'skills.yaml'), 'utf-8'),
  ]);

  const eligibility = parseRouterTeamEligibility(routerText);
  const registryPaths = parseSkillRegistryPaths(registryText);
  const names = new Set(['step-router']);

  for (const entry of eligibility) {
    if (
      entry.primary.includes(normalizedTeam) ||
      entry.consumers.includes(normalizedTeam) ||
      entry.consumers.includes('*')
    ) {
      names.add(entry.name);
    }
  }

  const paths = [];
  for (const name of names) {
    const skillPath = registryPaths.get(name);
    if (!skillPath) {
      throw new Error(`Router/Skill Registry mismatch: '${name}' has no canonical SKILL.md path`);
    }
    paths.push(skillPath);
  }

  return paths.sort();
}

/**
 * Resolve all files for a specific team
 * @param {string} teamCode 
 * @returns {Promise<{
 *   team: { id: string, name: string, nameEn: string, description: string, clusterId: string, clusterName: string, clusterRouter: string, skills: string[], paths: string[], starterPrompts: string[] },
 *   files: Array<{ relativePath: string, sourcePath: string, type: 'skill'|'rule'|'doc' }>
 * }>}
 */
export async function resolveTeamFiles(teamCode) {
  const teams = await getAvailableTeams();
  const team = teams.find((t) => t.id.toLowerCase() === teamCode.toLowerCase());

  if (!team) {
    const available = teams.map((t) => t.id).join(', ');
    throw new Error(`Unknown team '${teamCode}'. Available teams (22): ${available}`);
  }

  const files = [];

  // 1. Resolve only team-eligible Skills from Router Registry.
  // Namespace folders (common/pm/creative/dev) organize source files but must
  // not expand a team's search space by themselves.
  const teamSkillPaths = await resolveTeamSkillPaths(team.id);
  const addedSkillFiles = new Set();

  for (const skillPath of teamSkillPaths) {
    const relativeDir = dirname(skillPath);
    const skillDir = join(PACKAGE_ROOT, relativeDir);
    if (!(await pathExists(skillDir))) continue;

    const relFiles = await listFilesRecursive(skillDir);
    for (const rel of relFiles) {
      const relativePath = `${relativeDir}/${rel}`.replace(/\\/g, '/');
      if (addedSkillFiles.has(relativePath)) continue;
      addedSkillFiles.add(relativePath);
      files.push({
        relativePath,
        sourcePath: join(skillDir, rel),
        type: 'skill',
      });
    }
  }

  // 2. Resolve approved rules
  const rulesDir = join(PACKAGE_ROOT, 'rules');
  if (await pathExists(rulesDir)) {
    const relRules = await listFilesRecursive(rulesDir);
    for (const rel of relRules) {
      files.push({
        relativePath: `rules/${rel}`,
        sourcePath: join(rulesDir, rel),
        type: 'rule',
      });
    }
  }

  // 3. Resolve safe docs
  const safeDocs = [
    'methods/intelligence/thai-context-and-intent.md',
    'methods/intelligence/thai-decision-and-action.md',
    'methods/creative/README.md',
    'methods/creative/creative-thinking.md',
    'methods/creative/outcome-driven-thinking.md',
    'methods/creative/zero-budget-differentiation.md',
    'methods/creative/humanizer-and-copy-gates.md',
    'methods/creative/visual-taste-and-hierarchy.md',
    'methods/creative/stakeholder-interrogation.md',
    'methods/creative/authentic-storytelling.md',
    'methods/creative/creative-questioning.md',
    'methods/creative/human-insight-discovery.md',
    'methods/creative/idea-selection-framework.md',
    'methods/creative/brand-loyalty-and-community.md',
    'methods/creative/creative-taste-training.md',
    'knowledge/step-context.md',
    'knowledge/step-public-profile.md',
    'knowledge/step-executive-board.md',
    'knowledge/project-code-scheme.md',
    'knowledge/receipt-buyer-identity.md',
    'roles-and-ownership.md',
    'knowledge-policy.md',
    'privacy-preflight.md',
    'knowledge/teams.md',
    'step-router.md',
    'knowledge/hr-personnel-welfare-index.md',
    'knowledge/career-path-index.md',
    'knowledge/hr-service-channels.md',
    'knowledge/cc-iso-document-register.md',
    'knowledge/afp-operational-circulars.md',
    'knowledge/afp-category-a.md',
    'knowledge/afp-bv-travel-reason.md',
    'third-party-methods.md',
    'document-coauthoring.md',
    'google-workspace-connector.md',
    'tool-usability-eval.md',
    'office-workflows.md',
    'event-run-of-show.md',
    'spreadsheet-run-of-show.md',
    'thai-data-formatting.md',
    'thai-skill-connections.md',
    'third-party-notices/claude-thai-skills-MIT.txt',
    'knowledge/mis-iso-document-register.md',
    'knowledge/qms-working-master-list.md',
    'knowledge/qms-working-reference.md',
    'knowledge/afp-regulation-hierarchy.md',
    'skill-authoring-standard.md',
    'knowledge/facility-equipment-index.md',
    'knowledge/qm-qm-001.md',
    'knowledge/mis-master-lists.md',
    'knowledge/qp-af-001.md',
    'knowledge/qp-af-002.md',
    'knowledge/qp-af-003.md',
    'knowledge/qp-af-004.md',
    'knowledge/qp-dc-001.md',
    'knowledge/qp-dc-002.md',
    'knowledge/qp-qm-001.md',
    'knowledge/qp-qm-002.md',
    'knowledge/qp-qm-003.md',
    'knowledge/qp-qm-004.md',
    'knowledge/qp-qs-001.md',
    'knowledge/qp-qs-002.md',
  ];
  for (const doc of safeDocs) {
    const docPath = join(PACKAGE_ROOT, 'docs', doc);
    if (await pathExists(docPath)) {
      files.push({
        relativePath: `docs/${doc}`,
        sourcePath: docPath,
        type: 'doc',
      });
    }
  }

  return { team, files };
}

