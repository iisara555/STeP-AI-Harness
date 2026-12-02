import { homedir } from 'node:os';
import { join } from 'node:path';
import { detectPlatformTools } from './tool-detection.js';

/**
 * Detect installed AI tools on Windows across 8 categories
 * @param {object} [options]
 * @param {string} [options.home]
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
export async function detectWindowsTools(options = {}) {
  const home = options.home || homedir();
  const appData = options.appData || (options.home ? join(home, 'AppData', 'Roaming') : (process.env.APPDATA || join(home, 'AppData', 'Roaming')));
  const localAppData = options.localAppData || (options.home ? join(home, 'AppData', 'Local') : (process.env.LOCALAPPDATA || join(home, 'AppData', 'Local')));

  const pathsByTool = {
    cursor: [
      join(localAppData, 'Programs', 'cursor'),
      join(appData, 'Cursor'),
      join(home, '.cursor'),
    ],
    opencode: [
      join(appData, 'OpenCode'),
      join(localAppData, 'Programs', 'OpenCode'),
      join(home, '.opencode'),
    ],
    claude: [
      join(appData, 'Claude'),
      join(home, '.claude'),
      join(localAppData, 'Programs', 'Claude'),
    ],
    chatgpt: [
      join(localAppData, 'Programs', 'ChatGPT'),
      join(appData, 'ChatGPT'),
      join(localAppData, 'ChatGPT'),
    ],
    antigravity: [
      join(home, '.gemini', 'antigravity-ide'),
      join(home, '.gemini'),
    ],
    hermes: [
      join(home, '.hermes'),
      join(home, 'hermes'),
      join(localAppData, 'Programs', 'Hermes'),
      join(appData, 'Hermes'),
    ],
    windsurf: [
      join(localAppData, 'Programs', 'Windsurf'),
      join(appData, 'Windsurf'),
      join(home, '.windsurf'),
    ],
    codex: [
      join(appData, 'Code'),
      join(home, '.vscode'),
      join(localAppData, 'Programs', 'Microsoft VS Code'),
    ],
  };
  return detectPlatformTools(pathsByTool, options.home ? undefined : 'where');
}
