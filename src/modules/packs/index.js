import {
  lstatSync,
  readFileSync,
  readdirSync,
  mkdirSync,
  writeFileSync,
  renameSync,
  rmSync,
  existsSync,
} from "node:fs";
import { resolve, join, relative, dirname, basename } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { evaluatePrivacyGate } from "../privacy/index.js";
import { reviewPack, REVIEW_MESSAGES, STANDARD_HEADINGS } from "./review.js";

const ID = /^[a-z][a-z0-9-]{0,63}$/;
const EVENTS = [
  "session_start",
  "session_end",
  "user_prompt_submit",
  "pre_tool_use",
  "post_tool_use",
  "pre_compact",
  "post_compact",
  "stop",
];
const plain = (v) => v && typeof v === "object" && !Array.isArray(v);
const keys = (v, allowed) =>
  plain(v) && Object.keys(v).every((k) => allowed.includes(k));
const safe = (p) =>
  typeof p === "string" &&
  p.length <= 250 &&
  !p.startsWith("/") &&
  !p.includes("\\") &&
  p
    .split("/")
    .every((s) => s && s !== "." && s !== ".." && /^[a-zA-Z0-9_. -]+$/.test(s));
function regular(path, folder = false) {
  const s = lstatSync(path);
  if (
    s.isSymbolicLink() ||
    (folder ? !s.isDirectory() : !s.isFile() || s.nlink !== 1)
  )
    throw new Error("PACK_LINK_REJECTED");
  return s;
}
function tree(root) {
  regular(root, true);
  const files = new Map();
  let total = 0;
  const walk = (dir) => {
    for (const name of readdirSync(dir).sort()) {
      if (
        !/^[a-zA-Z0-9_. -]{1,120}$/.test(name) ||
        /^(?:\.env|\.git|node_modules|credentials?|tokens?|secrets?|USER\.md|MEMORY\.md|AGENTS\.md)/i.test(
          name,
        )
      )
        throw new Error("PACK_PRIVATE_FILE");
      const full = join(dir, name),
        s = lstatSync(full),
        path = relative(root, full).replaceAll("\\", "/");
      if (!safe(path) || s.isSymbolicLink())
        throw new Error("PACK_LINK_REJECTED");
      if (s.isDirectory()) {
        if (path.split("/").length > 8) throw new Error("PACK_LIMIT");
        walk(full);
        continue;
      }
      regular(full);
      total += s.size;
      if (s.size > 200_000 || total > 2_000_000 || files.size >= 120)
        throw new Error("PACK_LIMIT");
      const bytes = readFileSync(full);
      privateCheck(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
      files.set(path, bytes);
    }
  };
  walk(root);
  return files;
}
function privateCheck(text) {
  const scan = evaluatePrivacyGate(text);
  if (
    scan.action !== "pass" ||
    scan.containsPersonalData ||
    scan.redactedText !== text
  )
    throw new Error("PACK_PRIVACY_REVIEW_REQUIRED");
}
const AUTHORITY = /^(?:tools|permissions|authority|hooks|allowed-tools)\s*:/i;
const slug = (value) =>
  String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^[^a-z]+/, "")
    .slice(0, 64)
    .replace(/-+$/, "");
/**
 * Make one staff-written Skill file importable without asking staff to edit YAML. A Skill cannot grant tools or
 * permissions, so such header lines are removed (never honoured) and reported. A missing or non-conforming name is
 * derived from the file or folder name, and a missing description from the first line of text. `notes` says what
 * changed so the app can tell the person.
 */
export function normalizeSkillText(text, { fallbackName = "", stripAuthority = true } = {}) {
  if (typeof text !== "string") throw new Error("PACK_SKILL_INVALID");
  const notes = [];
  const source = text.replace(/^﻿/, "");
  const match = source.match(/^---\r?\n(?:([\s\S]{0,8000}?)\r?\n)?---(?:\r?\n|$)/);
  const body = match ? source.slice(match[0].length) : source;
  const kept = [];
  const removed = new Set();
  let skipping = false;
  for (const line of match?.[1] ? match[1].split(/\r?\n/) : []) {
    if (AUTHORITY.test(line)) {
      if (!stripAuthority) throw new Error("PACK_AUTHORITY_REJECTED");
      removed.add(line.split(":")[0].trim().toLowerCase());
      skipping = true;
      continue;
    }
    // A removed key's value may continue on indented lines or as a YAML list.
    if (skipping && (/^\s+\S/.test(line) || /^-\s/.test(line))) continue;
    skipping = false;
    kept.push(line);
  }
  if (removed.size) notes.push({ code: "removed-authority", keys: [...removed] });
  const nameLine = kept.findIndex((l) => /^name\s*:/.test(l));
  const given =
    nameLine >= 0
      ? kept[nameLine].replace(/^name\s*:\s*/, "").replace(/^["']|["']$/g, "").trim()
      : "";
  let id = ID.test(given) ? given : slug(given) || slug(fallbackName);
  if (!ID.test(id)) id = "my-skill-" + createHash("sha256").update(source).digest("hex").slice(0, 6);
  if (id !== given) notes.push({ code: "named", name: id });
  if (nameLine >= 0) kept.splice(nameLine, 1);
  const header = [`name: ${id}`];
  if (!kept.some((l) => /^description\s*:\s*\S/.test(l))) {
    const first = body
      .split(/\r?\n/)
      .map((l) => l.replace(/^#+\s*/, "").replace(/[*_`>]/g, "").trim())
      .find((l) => l && !/^[-=]{3,}$/.test(l));
    if (!first) throw new Error("PACK_SKILL_INVALID");
    header.push(`description: ${JSON.stringify(first.slice(0, 200))}`);
    notes.push({ code: "described" });
    for (let i = kept.length - 1; i >= 0; i--) if (/^description\s*:/.test(kept[i])) kept.splice(i, 1);
  }
  header.push(...kept.filter((l) => l.trim()));
  // A file that needed no fix keeps its exact bytes, so its digest (and any approval of it) is unchanged.
  if (!notes.length && match && source === text) return { id, text, notes };
  return {
    id,
    text: `---\n${header.join("\n")}\n---\n${match ? "" : "\n"}${body}`,
    notes,
  };
}
function frontmatter(text) {
  const match = text.match(/^---\r?\n([\s\S]{1,8000}?)\r?\n---(?:\r?\n|$)/);
  if (
    !match ||
    /^(?:tools|permissions|authority|hooks|allowed-tools)\s*:/im.test(match[1])
  )
    throw new Error("PACK_AUTHORITY_REJECTED");
  const name = match[1].match(
    /^name:\s*["']?([a-z][a-z0-9-]{0,63})["']?\s*$/m,
  )?.[1];
  if (!name || !/^description:\s*\S/m.test(match[1]))
    throw new Error("PACK_SKILL_INVALID");
  return name;
}
export function validatePack(manifest, files) {
  if (
    !keys(manifest, [
      "schema_version",
      "name",
      "version",
      "skills",
      "hooks",
      "agents",
    ]) ||
    manifest.schema_version !== 1 ||
    !ID.test(manifest.name) ||
    !/^\d+\.\d+\.\d+$/.test(manifest.version) ||
    !Array.isArray(manifest.skills) ||
    !manifest.skills.length ||
    manifest.skills.length > 40 ||
    !Array.isArray(manifest.hooks || []) ||
    (manifest.hooks || []).length > 20 ||
    !Array.isArray(manifest.agents || []) ||
    (manifest.agents || []).length > 20
  )
    throw new Error("PACK_MANIFEST_INVALID");
  const seen = new Set();
  for (const [kind, assets] of [
    ["skill", manifest.skills],
    ["agent", manifest.agents || []],
  ])
    for (const a of assets) {
      if (
        !keys(a, ["id", "path"]) ||
        !ID.test(a.id) ||
        !safe(a.path) ||
        !files.has(a.path) ||
        (kind === "skill"
          ? !a.path.endsWith("SKILL.md")
          : !a.path.endsWith(".md")) ||
        seen.has(kind + ":" + a.id)
      )
        throw new Error("PACK_ASSET_INVALID");
      seen.add(kind + ":" + a.id);
      if (frontmatter(files.get(a.path).toString("utf8")) !== a.id)
        throw new Error("PACK_ASSET_INVALID");
    }
  for (const h of manifest.hooks || []) {
    if (
      !keys(h, [
        "event",
        "type",
        "command",
        "url",
        "matcher",
        "timeoutSeconds",
        "blockOnFailure",
        "priority",
      ]) ||
      !EVENTS.includes(h.event) ||
      !["command", "http"].includes(h.type) ||
      h.blockOnFailure !== true ||
      !Number.isInteger(h.timeoutSeconds) ||
      h.timeoutSeconds < 1 ||
      h.timeoutSeconds > 60 ||
      !Number.isInteger(h.priority ?? 0) ||
      (h.matcher !== undefined &&
        (typeof h.matcher !== "string" || !/^[a-zA-Z0-9_*?:-]{1,200}$/.test(h.matcher)))
    )
      throw new Error("PACK_HOOK_INVALID");
    if (
      h.type === "command" &&
      (typeof h.command !== "string" ||
        !h.command.trim() ||
        h.command.length > 2000 ||
        h.url !== undefined)
    )
      throw new Error("PACK_HOOK_INVALID");
    if (h.type === "http") {
      const u = new URL(h.url);
      if (
        u.protocol !== "https:" ||
        u.username ||
        u.password ||
        u.hash ||
        u.search ||
        h.command !== undefined
      )
        throw new Error("PACK_HOOK_INVALID");
    }
  }
  return manifest;
}
const digest = (files) => {
  const h = createHash("sha256");
  for (const [path, bytes] of [...files].sort(([a], [b]) => a.localeCompare(b)))
    h.update(path + "\0" + bytes.length + "\0").update(bytes);
  return h.digest("hex");
};
function base(workspace) {
  const root = resolve(workspace);
  regular(root, true);
  let full = root;
  for (const dir of [".step", "packs"]) {
    full = join(full, dir);
    if (!existsSync(full)) mkdirSync(full, { mode: 0o700 });
    regular(full, true);
  }
  return full;
}
function read(workspace, id) {
  if (!ID.test(id)) throw new Error("PACK_ID_INVALID");
  const folder = join(base(workspace), id);
  regular(folder, true);
  const assets = join(folder, "assets"),
    files = tree(assets),
    manifest = validatePack(
      JSON.parse(files.get("pack.json")?.toString("utf8") || "{}"),
      files,
    );
  if (manifest.name !== id) throw new Error("PACK_ID_INVALID");
  const hash = digest(files);
  let state = {},
    credit;
  try {
    regular(join(folder, "enabled.json"));
    state = JSON.parse(readFileSync(join(folder, "enabled.json"), "utf8"));
  } catch {}
  try {
    regular(join(folder, "credit.json"));
    credit = creditOf(JSON.parse(readFileSync(join(folder, "credit.json"), "utf8")));
  } catch {}
  return {
    folder,
    assets,
    files,
    manifest,
    digest: hash,
    state,
    credit,
    usage: usageOf(folder),
    promotion: promotionOf(folder),
    review: reviewPack(manifest, files),
  };
}
// Who uploaded the pack, for credit. Kept beside the pack, never inside its files, so it is not part of the digest
// or of anything a model reads; showing it beyond this computer needs the uploader's consent (orgConsent).
const field = (v) =>
  typeof v === "string"
    ? v.replace(/[\u0000-\u001f\u007f<>]/g, "").trim().slice(0, 80)
    : "";
function creditOf(value) {
  if (!plain(value)) return undefined;
  const name = field(value.name);
  if (!name) return undefined;
  const at = typeof value.uploadedAt === "string" && !Number.isNaN(Date.parse(value.uploadedAt))
    ? new Date(value.uploadedAt).toISOString()
    : new Date().toISOString();
  return { name, team: field(value.team), uploadedAt: at, orgConsent: value.orgConsent === true };
}
// A staff member may use a text-only pack on their own computer once the automated review finds nothing that fails
// (owner's decision, 2026-10-16). It never runs hooks or agent templates; sharing with a team or the organization still
// goes through an administrator's approved digest. The review is re-run on every read, so an edited file closes it.
function personalUse(pack, policy) {
  return (
    policy?.features?.staffSkills !== false &&
    pack.review.status !== "fail" &&
    !(pack.manifest.hooks || []).length &&
    !(pack.manifest.agents || []).length
  );
}
function adminApproved(pack, policy) {
  return (
    policy?.features?.skillPacks === true &&
    Array.isArray(policy.skillPacks?.approvedDigests) &&
    policy.skillPacks.approvedDigests.includes(pack.digest)
  );
}
function allowed(pack, policy) {
  if (pack.state.digest !== pack.digest || pack.state.enabled !== true) return false;
  return pack.state.personal === true ? personalUse(pack, policy) : adminApproved(pack, policy);
}
// Local usage counts so staff and admins can see which Skills are used before promoting them. Never leaves the computer.
function usageOf(folder) {
  try {
    regular(join(folder, "usage.json"));
    const u = JSON.parse(readFileSync(join(folder, "usage.json"), "utf8"));
    const count = Number.isSafeInteger(u.count) && u.count > 0 ? u.count : 0;
    const last = typeof u.lastUsedAt === "string" && !Number.isNaN(Date.parse(u.lastUsedAt)) ? u.lastUsedAt : undefined;
    return { count, ...(last ? { lastUsedAt: last } : {}) };
  } catch {
    return { count: 0 };
  }
}
function recordUse(folder) {
  const next = { count: usageOf(folder).count + 1, lastUsedAt: new Date().toISOString() };
  const temp = join(folder, "usage-" + randomUUID() + ".tmp");
  try {
    writeFileSync(temp, JSON.stringify(next), { flag: "wx", mode: 0o600 });
    renameSync(temp, join(folder, "usage.json"));
  } catch {
    // A count that cannot be written never blocks using the Skill.
    if (existsSync(temp)) rmSync(temp, { force: true });
  }
}
// "เสนอให้องค์กรใช้": the staff member sends a pack that passed the review to the administrators' intake sheet. What
// is sent is built here so the app and its tests agree: the pack's own text files, the review findings, the local use
// count and the uploader's credit. The caller runs the privacy check and asks consent before sending anything.
function promotionOf(folder) {
  try {
    regular(join(folder, "promotion.json"));
    const p = JSON.parse(readFileSync(join(folder, "promotion.json"), "utf8"));
    if (
      !/^[a-f0-9]{64}$/.test(p.digest) ||
      typeof p.submittedAt !== "string" ||
      Number.isNaN(Date.parse(p.submittedAt))
    )
      return undefined;
    return {
      digest: p.digest,
      submittedAt: p.submittedAt,
      ...(typeof p.reference === "string" ? { reference: field(p.reference) } : {}),
    };
  } catch {
    return undefined;
  }
}
export function promotionPayload(workspace, id, { credit } = {}) {
  const p = read(workspace, id);
  // Packs imported before credit existed are credited to the person sending them now.
  if (!p.credit) p.credit = creditOf(credit);
  if (p.review.status === "fail") throw new Error("PACK_REVIEW_FAILED");
  if ((p.manifest.hooks || []).length || (p.manifest.agents || []).length)
    throw new Error("PACK_PROMOTION_TEXT_ONLY");
  if (!p.credit) throw new Error("PACK_CREDIT_REQUIRED");
  return {
    schema: 1,
    pack: {
      id,
      version: String(p.manifest.version || ""),
      digest: p.digest,
      skills: p.manifest.skills.map((s) => s.id),
    },
    review: {
      status: p.review.status,
      findings: p.review.findings.map(({ level, code, file, line, message }) => ({
        level,
        code,
        file,
        line,
        message,
      })),
    },
    usage: p.usage,
    contributor: { name: p.credit.name, team: p.credit.team, uploadedAt: p.credit.uploadedAt },
    files: [...p.files]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([path, bytes]) => ({ path, text: bytes.toString("utf8") })),
  };
}
// After the intake accepted it: remember what was sent and record the uploader's consent to be credited by name.
export function recordPromotion(workspace, id, { digest, reference, credit } = {}) {
  const p = read(workspace, id);
  if (digest !== p.digest) throw new Error("PACK_CHANGED");
  const promotion = {
    digest,
    submittedAt: new Date().toISOString(),
    ...(typeof reference === "string" && reference ? { reference: field(reference) } : {}),
  };
  const write = (name, value) => {
    const temp = join(p.folder, name + "-" + randomUUID() + ".tmp");
    writeFileSync(temp, JSON.stringify(value), { flag: "wx", mode: 0o600 });
    renameSync(temp, join(p.folder, name + ".json"));
  };
  write("promotion", promotion);
  const uploader = p.credit || creditOf(credit);
  if (uploader) write("credit", { ...uploader, orgConsent: true });
  return promotion;
}
// Importing is only useful when an import can be used: personally (staffSkills, default on) or after admin approval (skillPacks).
export function packImportAllowed(policy) {
  return (
    policy?.features?.skillPacks === true ||
    policy?.features?.staffSkills !== false
  );
}

const textPack = (name, skills, files) => {
  const manifest = { schema_version: 1, name, version: "1.0.0", skills, hooks: [], agents: [] };
  files.set("pack.json", Buffer.from(JSON.stringify(manifest, null, 2) + "\n"));
  return manifest;
};
// A free pack name: the Skill's own name, or name-2, name-3... when an earlier, different import already uses it.
function freeName(workspace, id, files) {
  const root = base(workspace);
  for (let n = 1; n <= 20; n++) {
    const name = n === 1 ? id : `${id.slice(0, 60)}-${n}`;
    if (!existsSync(join(root, name))) return name;
    let same = false;
    try {
      same = read(workspace, name).files.get("SKILL.md")?.equals(files.get("SKILL.md")) === true;
    } catch {}
    // Importing the very same file again changes nothing.
    if (same) throw new Error("PACK_ALREADY_INSTALLED");
  }
  throw new Error("PACK_ALREADY_INSTALLED");
}
/** Install one Skill text (a single Markdown file, or one drafted in the app) as a text-only pack of its own. */
export function installSkillText(workspace, text, { credit, fallbackName = "", notes = [] } = {}) {
  if (typeof text !== "string" || Buffer.byteLength(text) > 200_000) throw new Error("PACK_LIMIT");
  const skill = normalizeSkillText(text, { fallbackName });
  privateCheck(skill.text);
  const files = new Map([["SKILL.md", Buffer.from(skill.text, "utf8")]]);
  const name = freeName(workspace, skill.id, files);
  const all = [...notes, ...skill.notes];
  if (name !== skill.id) all.push({ code: "renamed", name });
  const manifest = textPack(name, [{ id: skill.id, path: "SKILL.md" }], files);
  return { ...place(workspace, manifest, files, credit), notes: all };
}
/** "เลือกไฟล์ Skill": one .md file, any case of SKILL.md, no folder or pack name needed. */
export function installSkillFile(workspace, source, { credit } = {}) {
  const path = resolve(source);
  const s = regular(path);
  if (!/\.(?:md|markdown|txt)$/i.test(path)) throw new Error("PACK_SKILL_FILE_TYPE");
  if (s.size > 200_000) throw new Error("PACK_LIMIT");
  const text = new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(path));
  const stem = basename(path).replace(/\.[^.]+$/, "");
  // A file called SKILL.md is named after its folder, as Skill folders are.
  const fallbackName = stem.toLowerCase() === "skill" ? basename(dirname(path)) : stem;
  return installSkillText(workspace, text, { credit, fallbackName });
}

export function installPack(workspace, source, { name, credit } = {}) {
  const files = tree(resolve(source));
  let manifest;
  const notes = [];
  if (files.has("pack.json"))
    manifest = JSON.parse(files.get("pack.json").toString("utf8"));
  else {
    // A folder without pack.json: accept skill.md in any case and derive missing names. A tool grant in a folder's
    // Skill is still refused outright; only a single file chosen by its author has such lines removed.
    const skills = [];
    for (const [path, bytes] of [...files]) {
      if (basename(path).toLowerCase() !== "skill.md") continue;
      const dir = dirname(path).replaceAll("\\", "/");
      const target = dir === "." ? "SKILL.md" : `${dir}/SKILL.md`;
      const skill = normalizeSkillText(bytes.toString("utf8"), {
        fallbackName: dir === "." ? basename(resolve(source)) : basename(dir),
        stripAuthority: false,
      });
      notes.push(...skill.notes);
      files.delete(path);
      files.set(target, Buffer.from(skill.text, "utf8"));
      skills.push({ id: skill.id, path: target });
    }
    const packName = ID.test(name || "")
      ? name
      : skills.length === 1
        ? skills[0].id
        : slug(basename(resolve(source)));
    if (!ID.test(packName)) throw new Error("PACK_NAME_REQUIRED");
    manifest = textPack(packName, skills, files);
  }
  return { ...place(workspace, manifest, files, credit), ...(notes.length ? { notes } : {}) };
}
function place(workspace, manifest, files, credit) {
  validatePack(manifest, files);
  const dest = join(base(workspace), manifest.name);
  if (existsSync(dest)) throw new Error("PACK_ALREADY_INSTALLED");
  const stage = join(base(workspace), "stage-" + randomUUID());
  mkdirSync(stage, { mode: 0o700 });
  try {
    for (const [path, b] of files) {
      const out = join(stage, "assets", path);
      mkdirSync(dirname(out), { recursive: true, mode: 0o700 });
      writeFileSync(out, b, { flag: "wx", mode: 0o600 });
    }
    writeFileSync(
      join(stage, "enabled.json"),
      JSON.stringify({ enabled: false, digest: digest(files) }),
      { flag: "wx", mode: 0o600 },
    );
    const uploader = creditOf(credit);
    if (uploader)
      writeFileSync(join(stage, "credit.json"), JSON.stringify(uploader), {
        flag: "wx",
        mode: 0o600,
      });
    renameSync(stage, dest);
    return {
      id: manifest.name,
      digest: digest(files),
      enabled: false,
      review: reviewPack(manifest, files),
      ...(uploader ? { credit: uploader } : {}),
      skills: manifest.skills,
      agents: manifest.agents || [],
      hooks: (manifest.hooks || []).length,
    };
  } finally {
    if (existsSync(stage)) rmSync(stage, { recursive: true, force: true });
  }
}
// Standard findings the AI can fix by restructuring one SKILL.md. A long file (needs references/) and every safety
// finding are left to people: the AI must never be the one to "clean up" an injected or unsafe instruction.
const FIXABLE = new Set([
  "standard.frontmatter",
  "standard.version",
  "standard.headings",
  "standard.headings3",
  "standard.updated",
  "standard.description",
  "standard.keys",
  "standard.source",
  "standard.authority",
]);
/** The first Skill file in a pack whose Standard check the AI can fix, or null when there is none to fix. */
function fixTarget(pack) {
  if ((pack.manifest.hooks || []).length || (pack.manifest.agents || []).length) return null;
  if (pack.review.findings.some((f) => f.area === "safety" && f.level === "fail")) return null;
  const files = new Set(pack.review.findings.filter((f) => FIXABLE.has(f.code) && f.file).map((f) => f.file));
  return pack.manifest.skills.find((s) => files.has(s.path)) || null;
}
/** Pin a Skill text's header name to the given id, after the usual import fixes (no tool grants). */
export function skillTextNamed(text, id) {
  let skill = normalizeSkillText(text, { fallbackName: id });
  if (skill.id !== id) skill = normalizeSkillText(skill.text.replace(/^name\s*:.*$/m, `name: ${id}`), { fallbackName: id });
  if (skill.id !== id) throw new Error("PACK_SKILL_INVALID");
  return skill.text;
}
/** "ให้ AI แก้ตามมาตรฐาน": the Skill file to rewrite, with its findings and the pack digest it was read at. */
export function packSkillToFix(workspace, id) {
  const p = read(workspace, id);
  const skill = fixTarget(p);
  if (!skill) throw new Error("PACK_FIX_UNAVAILABLE");
  return {
    pack: id,
    id: skill.id,
    path: skill.path,
    digest: p.digest,
    text: p.files.get(skill.path).toString("utf8"),
    findings: p.review.findings.filter((f) => f.file === skill.path && f.area === "standard"),
  };
}
/**
 * Save the reviewed rewrite over one Skill file of an imported pack. The pack keeps its name, credit and other files;
 * the first original is kept beside the pack (outside its files, so not in the digest) in case the person wants it back.
 * The new file goes through the same privacy gate and review as an import, and is not turned on here.
 */
export function replacePackSkill(workspace, id, { path, text, digest: expected } = {}) {
  if (typeof text !== "string" || Buffer.byteLength(text) > 200_000) throw new Error("PACK_LIMIT");
  const p = read(workspace, id);
  if (p.digest !== expected) throw new Error("PACK_CHANGED");
  const skill = fixTarget(p);
  if (!skill || skill.path !== path) throw new Error("PACK_FIX_UNAVAILABLE");
  const fixed = skillTextNamed(text, skill.id);
  privateCheck(fixed);
  const files = new Map(p.files);
  files.set(path, Buffer.from(fixed, "utf8"));
  validatePack(p.manifest, files);
  const original = join(p.folder, "before-ai-fix.md");
  if (!existsSync(original)) writeFileSync(original, p.files.get(path), { flag: "wx", mode: 0o600 });
  const target = join(p.assets, path);
  regular(target);
  const temp = target + "." + randomUUID() + ".tmp";
  writeFileSync(temp, fixed, { flag: "wx", mode: 0o600 });
  renameSync(temp, target);
  return { id, digest: digest(files), review: reviewPack(p.manifest, files), skills: p.manifest.skills, agents: [], hooks: 0 };
}
/** "ลบ Skill": remove an imported pack, its use record and credit from this computer. A broken pack can be removed too. */
export function removePack(workspace, id) {
  if (!ID.test(id)) throw new Error("PACK_ID_INVALID");
  const root = base(workspace);
  const folder = join(root, id);
  if (!existsSync(folder)) throw new Error("PACK_NOT_FOUND");
  regular(folder, true);
  // Move out of the list first, so a removal cut short never leaves a half-deleted pack that still loads.
  const trash = join(root, "stage-" + randomUUID());
  renameSync(folder, trash);
  rmSync(trash, { recursive: true, force: true });
  return { id, removed: true };
}
export function listPacks(workspace, policy = {}) {
  return readdirSync(base(workspace))
    .filter((id) => ID.test(id) && !id.startsWith("stage-"))
    .map((id) => {
      try {
        const p = read(workspace, id);
        return {
          id,
          digest: p.digest,
          enabled: allowed(p, policy),
          personal: allowed(p, policy) && p.state.personal === true,
          personalAllowed: personalUse(p, policy),
          fixable: Boolean(fixTarget(p)),
          adminApproved: adminApproved(p, policy),
          review: p.review,
          usage: p.usage,
          promotable:
            typeof policy?.skillPacks?.submitUrl === "string" &&
            p.review.status !== "fail" &&
            !(p.manifest.hooks || []).length &&
            !(p.manifest.agents || []).length,
          ...(p.promotion ? { promotion: { ...p.promotion, current: p.promotion.digest === p.digest } } : {}),
          ...(p.credit ? { credit: p.credit } : {}),
          skills: p.manifest.skills,
          agents: p.manifest.agents || [],
          hooks: (p.manifest.hooks || []).length,
          hooksEnabled: allowed(p, policy) && p.state.hooks === true,
          agentsEnabled: allowed(p, policy) && p.state.agents === true,
        };
      } catch {
        return {
          id,
          enabled: false,
          invalid: true,
          skills: [],
          agents: [],
          hooks: 0,
        };
      }
    });
}
/** The Skills of every pack here as written, for the file that moves them to STeP web. A pack that no longer reads is left out. */
export function packSkillTexts(workspace) {
  return listPacks(workspace)
    .filter((pack) => !pack.invalid)
    .flatMap((pack) => {
      const { files } = read(workspace, pack.id);
      return pack.skills.map((skill) => ({ id: skill.id, text: files.get(skill.path).toString("utf8") }));
    });
}
export function enablePack(
  workspace,
  id,
  policy,
  {
    approve = false,
    hooks = false,
    agents = false,
    disable = false,
    personal = false,
  } = {},
) {
  const p = read(workspace, id);
  if (!disable && !approve) throw new Error("PACK_APPROVAL_REQUIRED");
  if (!disable && personal) {
    if (policy?.features?.staffSkills === false) throw new Error("PACK_PERSONAL_DISABLED");
    if (!personalUse(p, policy)) throw new Error("PACK_REVIEW_FAILED");
  } else if (!disable && !adminApproved(p, policy)) throw new Error("PACK_APPROVAL_REQUIRED");
  const state = {
    digest: p.digest,
    enabled: !disable,
    ...(personal && !disable ? { personal: true } : {}),
    hooks: hooks === true && !disable && !personal,
    agents: agents === true && !disable && !personal,
  };
  const temp = join(p.folder, "enabled-" + randomUUID() + ".tmp");
  writeFileSync(temp, JSON.stringify(state), { flag: "wx", mode: 0o600 });
  renameSync(temp, join(p.folder, "enabled.json"));
  return state;
}
export function packAsset(workspace, id, assetId, kind, policy) {
  const p = read(workspace, id);
  if (
    !allowed(p, policy) ||
    !["skill", "agent"].includes(kind) ||
    (kind === "agent" && p.state.agents !== true)
  )
    throw new Error("PACK_DISABLED");
  const asset = (
    kind === "skill" ? p.manifest.skills : p.manifest.agents || []
  ).find((a) => a.id === assetId);
  if (!asset) throw new Error("PACK_ASSET_INVALID");
  recordUse(p.folder);
  return {
    text: p.files.get(asset.path).toString("utf8"),
    label: id + "/" + assetId,
    digest: p.digest,
  };
}
export function inspectPackSource(sourceDir) {
  const files = tree(resolve(sourceDir));
  if (!files.has("pack.json")) throw new Error("PACK_NAME_REQUIRED");
  let manifest;
  try {
    manifest = JSON.parse(files.get("pack.json").toString("utf8"));
  } catch {
    throw new Error("PACK_MANIFEST_INVALID");
  }
  validatePack(manifest, files);
  return {
    id: manifest.name,
    version: manifest.version,
    digest: digest(files),
    manifest,
    review: reviewPack(manifest, files),
    skills: manifest.skills,
    agents: manifest.agents || [],
    hooks: manifest.hooks || [],
    fileCount: files.size,
  };
}
export function enabledPackHooks(workspace, policy) {
  // Disabled packs cannot supply hooks; do not touch a stale or unavailable workspace just to confirm that.
  if (policy?.features?.skillPacks !== true) return [];
  return listPacks(workspace, policy)
    .filter((p) => p.enabled && p.hooksEnabled)
    .flatMap((p) =>
      (read(workspace, p.id).manifest.hooks || []).map((h) => ({
        ...h,
        priority: Number.isInteger(h.priority) ? h.priority : 0,
        ...(h.type === "http" ? { headers: {} } : {}),
      })),
    );
}
export { reviewPack, REVIEW_MESSAGES, STANDARD_HEADINGS };
export function exportPack(
  workspace,
  id,
  destination,
  { approve = false } = {},
) {
  if (!approve) throw new Error("PACK_EXPORT_APPROVAL_REQUIRED");
  const p = read(workspace, id),
    out = resolve(destination);
  if (existsSync(out)) throw new Error("PACK_EXPORT_EXISTS");
  regular(dirname(out), true);
  mkdirSync(out, { mode: 0o700 });
  for (const a of p.manifest.skills) {
    const prefix = dirname(a.path).replaceAll("\\", "/");
    for (const [path, bytes] of p.files) {
      if (
        path === "pack.json" ||
        (prefix !== "." && !path.startsWith(prefix + "/"))
      )
        continue;
      const rel = prefix === "." ? path : path.slice(prefix.length + 1),
        target = join(out, a.id, rel);
      mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
      writeFileSync(target, bytes, { flag: "wx", mode: 0o600 });
    }
  }
  return {
    skills: p.manifest.skills.length,
    destination: out,
    nativeExecutionAuthorized: false,
  };
}
