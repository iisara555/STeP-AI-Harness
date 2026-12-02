import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathExists } from '../utils/file-ops.js';

const execFileAsync = promisify(execFile);
const tools = [
  {
    id: 'cursor',
    name: 'Cursor IDE',
    commands: [],
    url: 'https://cursor.com',
    tier: 'free_quota',
    tierDisplay: 'สายฟรีมีโควตา (Free Quota)',
    description: 'AI Code & Document Editor ที่ฉลาดและใช้งานง่ายที่สุดสำหรับพนักงานทั่วไป',
    recommendation: 'ใช้บัญชี Cursor รุ่นฟรีได้ เปิดโฟลเดอร์ STeP AI แล้วคุยภาษาไทยได้',
    instructionFile: '.cursorrules',
  },
  {
    id: 'opencode',
    name: 'OpenCode AI Assistant',
    commands: ['opencode'],
    url: 'https://opencode.ai',
    tier: 'free_quota',
    tierDisplay: 'สายฟรีมีโควตา (Free Quota)',
    description: 'ผู้ช่วย AI พร้อมโควตาฟรี ใช้งานง่าย เหมาะสำหรับพนักงานที่เริ่มต้นใช้งาน',
    recommendation: 'ใช้โมเดลฟรีได้โดยไม่ต้องสมัคร เปิดในโฟลเดอร์ STeP AI',
    instructionFile: 'OPENCODE.md',
  },
  {
    id: 'claude',
    name: 'Claude Desktop / Claude Code',
    commands: ['claude'],
    url: 'https://claude.ai/download',
    tier: 'paid_commercial',
    tierDisplay: 'สายจ่ายตังค์ / องค์กรจัดซื้อ (Paid / Commercial)',
    description: 'ผู้ช่วย AI ชั้นนำด้านการเขียนภาษาไทย ร่างหนังสือราชการ และวิเคราะห์เอกสาร',
    recommendation: 'เหมาะสำหรับงานเอกสาร สรุปรายงาน และตรวจทานภาษาไทยขั้นสูง (Claude Pro/Team)',
    instructionFile: 'CLAUDE.md',
  },
  {
    id: 'chatgpt',
    name: 'ChatGPT Desktop',
    commands: ['chatgpt'],
    url: 'https://chatgpt.com',
    tier: 'paid_commercial',
    tierDisplay: 'สายจ่ายตังค์ / องค์กรจัดซื้อ (Paid / Commercial)',
    description: 'ChatGPT Desktop App สำหรับแชท วิเคราะห์ข้อมูล และทำงานร่วมกับไฟล์งาน',
    recommendation: 'เหมาะสำหรับผู้ใช้งาน ChatGPT Plus / Team หรือสิทธิ์องค์กร',
    instructionFile: 'CHATGPT.md',
  },
  {
    id: 'antigravity',
    name: 'Gemini CLI / Google Antigravity',
    commands: ['agy', 'gemini'],
    url: 'https://github.com/google-gemini/gemini-cli',
    tier: 'free_quota',
    tierDisplay: 'สายฟรีมีโควตา (Free Quota)',
    description: 'ผู้ช่วย AI ของ Google ที่เปิดโฟลเดอร์งานได้ ใช้บัญชี Google รวมบัญชีที่ได้สิทธิ์นักศึกษา',
    recommendation: 'ล็อกอินด้วยบัญชี Google แล้วเลือกเชื่อถือโฟลเดอร์ STeP AI (Trust folder) เพื่อให้คำสั่ง step-ai รันได้โดยไม่ถามซ้ำ',
    instructionFile: 'GEMINI.md',
  },
  {
    id: 'hermes',
    name: 'Hermes Agent (Nous Research / Local AI)',
    commands: ['hermes', 'hermes-agent'],
    url: 'https://github.com/NousResearch/Hermes-Agent',
    tier: 'local_privacy',
    tierDisplay: 'สาย Local AI / ข้อมูลปลอดภัย 100% (Local / Privacy)',
    description: 'Open-Source AI Agent (Local AI) สำหรับประมวลผลภายในเครื่อง ปลอดภัยสูงสุดตามมาตรฐาน PDPA',
    recommendation: 'เหมาะสำหรับ Local AI, ความเป็นส่วนตัวข้อมูล และสายเทคนิค (pip install hermes-agent)',
    instructionFile: 'HERMES.md',
  },
  {
    id: 'windsurf',
    name: 'Windsurf AI IDE (Codeium)',
    commands: ['windsurf'],
    url: 'https://codeium.com/windsurf',
    tier: 'free_quota',
    tierDisplay: 'สายฟรีมีโควตา (Free Quota)',
    description: 'AI IDE เจเนอเรชันใหม่พร้อมระบบ Cascade Agent ทำงานต่อเนื่องอัตโนมัติ',
    recommendation: 'ทางเลือกใหม่อันทรงพลังเทียบเคียง Cursor พร้อมโควตาฟรี',
    instructionFile: '.windsurfrules',
  },
  {
    id: 'codex',
    name: 'VS Code + GitHub Copilot',
    commands: ['code'],
    url: 'https://code.visualstudio.com',
    tier: 'free_quota',
    tierDisplay: 'สายฟรีมีโควตา (Free Quota)',
    description: 'VS Code กับ GitHub Copilot ใช้บัญชี GitHub รุ่นฟรีได้ และอ่านคำสั่งจาก .github/copilot-instructions.md',
    recommendation: 'เปิดโฟลเดอร์ STeP AI แล้วใช้โหมด Agent ใน Copilot Chat',
    instructionFile: '.github/copilot-instructions.md',
  },
];

async function isInstalled(paths, commands, lookupCommand) {
  for (const path of paths) {
    if (await pathExists(path)) return true;
  }
  if (lookupCommand) {
    for (const command of commands) {
      try {
        await execFileAsync(lookupCommand, [command]);
        return true;
      } catch {
        // The next command can be an alternative name for the same tool.
      }
    }
  }
  return false;
}

export async function detectPlatformTools(pathsByTool, lookupCommand) {
  const detected = [];
  for (const { id, name, commands, ...details } of tools) {
    const installed = await isInstalled(pathsByTool[id], commands, lookupCommand);
    detected.push({ id, name, installed, ...details });
  }
  return detected;
}
