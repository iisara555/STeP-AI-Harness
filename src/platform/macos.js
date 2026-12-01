import { homedir, arch } from 'node:os';
import { join } from 'node:path';
import { detectPlatformTools } from './tool-detection.js';

/**
 * Get macOS CPU architecture description
 * @param {string} [overrideArch]
 * @returns {string}
 */
export function getMacCpuArch(overrideArch) {
  const a = overrideArch || arch();
  if (a === 'arm64') {
    return 'Apple Silicon (arm64)';
  }
  if (a === 'x64' || a === 'x86_64') {
    return 'Intel Mac (x86_64)';
  }
  return a;
}

/**
 * Detect installed AI tools on macOS across 8 categories
 * @param {object} [options]
 * @param {string} [options.home]
 * @param {string} [options.applicationsDir] - System Applications folder
 * @returns {Promise<Array<{
 *   id: string,
 *   name: string,
 *   installed: boolean,
 *   url: string,
 *   tier: 'free_quota' | 'paid_commercial' | 'local_privacy',
 *   tierDisplay: string,
 *   description: string,
 *   recommendation: string,
 *   instructionFile: string
 * }>>}
 */
export async function detectMacTools(options = {}) {
  const home = options.home || homedir();
  const applications = options.applicationsDir || '/Applications';

  const pathsByTool = {
    cursor: [
      join(applications, 'Cursor.app'),
      join(home, 'Applications', 'Cursor.app'),
      join(home, 'Library', 'Application Support', 'Cursor'),
      join(home, '.cursor'),
    ],
    opencode: [
      join(applications, 'OpenCode.app'),
      join(home, 'Applications', 'OpenCode.app'),
      join(home, 'Library', 'Application Support', 'OpenCode'),
      join(home, '.opencode'),
    ],
    claude: [
      join(applications, 'Claude.app'),
      join(home, 'Applications', 'Claude.app'),
      join(home, 'Library', 'Application Support', 'Claude'),
      join(home, '.claude'),
      join(home, '.claude-code'),
    ],
    chatgpt: [
      join(applications, 'ChatGPT.app'),
      join(home, 'Applications', 'ChatGPT.app'),
      join(home, 'Library', 'Application Support', 'ChatGPT'),
    ],
    antigravity: [
      join(home, '.gemini', 'antigravity-ide'),
      join(home, '.gemini'),
      join(applications, 'Google Antigravity.app'),
    ],
    hermes: [
      join(applications, 'Hermes.app'),
      join(home, 'Applications', 'Hermes.app'),
      join(home, '.hermes'),
      join(home, 'hermes'),
      join(home, 'Library', 'Application Support', 'hermes'),
    ],
    windsurf: [
      join(applications, 'Windsurf.app'),
      join(home, 'Applications', 'Windsurf.app'),
      join(home, 'Library', 'Application Support', 'Windsurf'),
      join(home, '.windsurf'),
    ],
    codex: [
      join(applications, 'Visual Studio Code.app'),
      join(home, 'Applications', 'Visual Studio Code.app'),
      join(home, 'Library', 'Application Support', 'Code'),
      join(home, '.vscode'),
    ],
  };
  return detectPlatformTools(pathsByTool, options.home ? undefined : 'which');
}
