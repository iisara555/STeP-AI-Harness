// The CI wrapper around the Skill evaluation gate: which Skills a pull request is compared on, and that a missing
// model key passes with a note instead of blocking the merge. No model is called here.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { changedSkills, runnableCases } from "../scripts/skill-eval-ci.mjs";

const repo = resolve(import.meta.dirname, "..");

test("only SKILL.md files under skills/<team>/<name>/ count, each Skill once", () => {
  assert.deepEqual(
    changedSkills([
      "skills/pm/meeting-summary/SKILL.md",
      "skills/pm/meeting-summary/references/example.md",
      "skills/common/document-review/SKILL.md",
      "skills/pm/meeting-summary/SKILL.md",
      "docs/knowledge/hr-service-channels.md",
      "evals/skills/meeting-summary.json",
    ]),
    ["meeting-summary", "document-review"],
  );
});

test("a Skill is run only when it has cases with assertions", () => {
  assert.ok(runnableCases(repo, "meeting-summary") > 0);
  assert.equal(runnableCases(repo, "no-such-skill"), 0);
});

test("without the model secrets the job passes and says why", async () => {
  const dir = await mkdtemp(join(tmpdir(), "skill-eval-ci-"));
  const summary = join(dir, "summary.md");
  const env = { PATH: process.env.PATH, GITHUB_STEP_SUMMARY: summary, EVENT: "pull_request" };
  const r = spawnSync(process.execPath, [join(repo, "scripts/skill-eval-ci.mjs")], { env, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(await readFile(summary, "utf8"), /ยังไม่ได้ตั้ง secret/);
});
