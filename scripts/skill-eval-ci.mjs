#!/usr/bin/env node
// CI wrapper for scripts/skill-eval-compare.mjs (.github/workflows/skill-eval.yml).
// On a pull request: finds the Skills whose SKILL.md changed against BASE, runs the old-vs-new comparison for each one
// that has eval cases (at most MAX_SKILLS), and writes one summary to the job page. Manual runs pass SKILL through.
// Without the model secrets it writes a note and passes: a missing key must never block a merge.
// Exit code 1 only when a Skill scores lower with the change.
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const MAX_SKILLS = 5;

/** Skill names from changed paths: skills/<team>/<name>/SKILL.md. */
export function changedSkills(paths) {
  const names = [];
  for (const path of paths) {
    if (!/^skills\/[^/]+\/[^/]+\/SKILL\.md$/.test(path)) continue;
    const name = basename(dirname(path));
    if (!names.includes(name)) names.push(name);
  }
  return names;
}

/** Cases the comparison would run (same filter as skill-eval-compare.mjs). */
export function runnableCases(root, name) {
  return [
    join(root, "evals/skills", name + ".json"),
    join(root, "evals/skills/pending", name + ".lessons.json"),
  ]
    .filter(existsSync)
    .flatMap((file) => JSON.parse(readFileSync(file, "utf8")).cases || [])
    .filter(
      (item) =>
        item.outputAssertions?.length && item.prompt && !/TODO/.test(item.prompt),
    ).length;
}

function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const env = process.env;
  const summary = (text) =>
    env.GITHUB_STEP_SUMMARY
      ? appendFileSync(env.GITHUB_STEP_SUMMARY, text + "\n")
      : console.log(text);

  if (!env.STEP_EVAL_BASE_URL || !env.STEP_EVAL_MODEL || !env.STEP_EVAL_KEY) {
    summary(
      "### Skill eval ข้าม\nยังไม่ได้ตั้ง secret `STEP_EVAL_BASE_URL`, `STEP_EVAL_MODEL`, `STEP_EVAL_KEY` จึงไม่ได้เทียบ Skill เก่ากับใหม่",
    );
    return 0;
  }
  const base = env.BASE || "origin/main";
  const runs = String(env.RUNS || "1");
  let names;
  let added = [];
  if (env.EVENT === "workflow_dispatch") names = [env.SKILL];
  else {
    const diff = (filter) =>
      execFileSync(
        "git",
        ["diff", "--name-only", `--diff-filter=${filter}`, `${base}...HEAD`],
        { cwd: root, encoding: "utf8" },
      )
        .split("\n")
        .filter(Boolean);
    names = changedSkills(diff("AM"));
    // A Skill this PR adds has no old version at BASE to compare with.
    added = changedSkills(diff("A"));
  }
  const rows = [];
  const reports = [];
  let worse = false;
  for (const [i, name] of names.entries()) {
    if (i >= MAX_SKILLS) {
      rows.push(`| ${name} | ข้าม (เกิน ${MAX_SKILLS} Skill ต่อรอบ กดรันเองได้) |`);
      continue;
    }
    if (added.includes(name)) {
      rows.push(`| ${name} | ข้าม (Skill ใหม่ ยังไม่มีฉบับเก่าให้เทียบ) |`);
      continue;
    }
    if (!runnableCases(root, name)) {
      rows.push(`| ${name} | ข้าม (ยังไม่มีชุดทดสอบใน evals/skills/${name}.json) |`);
      continue;
    }
    const out = `skill-eval-report-${name}.md`;
    const args = ["scripts/skill-eval-compare.mjs", name, "--base", base, "--runs", runs, "--out", out];
    if (env.EVENT === "workflow_dispatch" && env.CASES) args.push("--cases", env.CASES);
    const r = spawnSync(process.execPath, args, { cwd: root, stdio: "inherit" });
    if (r.status === 0) rows.push(`| ${name} | ไม่แย่ลง |`);
    else {
      worse = true;
      rows.push(`| ${name} | **แย่ลงหรือรันไม่ได้** ดูรายงาน |`);
    }
    if (existsSync(join(root, out))) reports.push(readFileSync(join(root, out), "utf8"));
  }
  summary(
    names.length
      ? ["### Skill eval (เก่า vs ใหม่)", "", "| Skill | ผล |", "| --- | --- |", ...rows, "", ...reports].join("\n")
      : "### Skill eval\nPR นี้ไม่ได้เปลี่ยน SKILL.md",
  );
  return worse ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]))
  process.exitCode = main();
