import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { discoverSkillResources, selectSkillBundle, tokenizeSearchText } from '../electron/skill-resources';

const root = resolve('..');

test('discoverSkillResources indexes templates, examples and references for real STeP Skills', async () => {
  const tor = await discoverSkillResources(root, 'skills/pm/tor-government-writing/SKILL.md');
  assert.ok(tor.templates.length >= 1, 'tor-government-writing has templates');
  assert.ok(tor.examples.length >= 1, 'tor-government-writing has examples');
  assert.ok(tor.references.length >= 1, 'tor-government-writing has references');
  assert.ok(tor.templates.every(t => t.path.startsWith('templates/')));
  assert.ok(tor.examples.every(e => e.path.startsWith('examples/')));
  assert.ok(tor.references.every(r => r.path.startsWith('references/')));

  const premortem = await discoverSkillResources(root, 'skills/pm/project-pre-mortem/SKILL.md');
  assert.ok(premortem.templates.some(t => t.path === 'templates/pre-mortem-matrix-template.md'));
});

test('selectSkillBundle preloads best-matching template and example within budget and marks [PRELOADED] in manifest', async () => {
  const bundle = await selectSkillBundle(root, 'skills/pm/tor-government-writing/SKILL.md', 'ช่วยร่าง TOR จัดซื้อครุภัณฑ์คอมพิวเตอร์', {
    skillName: 'tor-government-writing',
    mode: 'draft',
  });
  assert.match(bundle.manifestText, /<skill_resource_manifest skill="tor-government-writing">/);
  assert.match(bundle.manifestText, /templates\/tor-16-sections-template\.md[\s\S]*\[PRELOADED\]/);
  assert.match(bundle.preloadedText, /<skill_template path="templates\/tor-16-sections-template\.md"/);
  assert.match(bundle.preloadedText, /<skill_example path="examples\//);
  assert.ok(bundle.preloadedPaths.includes('templates/tor-16-sections-template.md'));
});

test('discoverSkillResources refuses paths outside the skills directory', async () => {
  const outside = await discoverSkillResources(root, '../outside/SKILL.md');
  assert.equal(outside.all.length, 0);
});

test('tokenizeSearchText segments Thai and English words for resource and lesson matching', () => {
  const tokens = tokenizeSearchText('ช่วยร่าง TOR จัดซื้อครุภัณฑ์คอมพิวเตอร์');
  assert.ok(tokens.includes('tor'));
  assert.ok(tokens.some(t => t.includes('ครุภัณฑ์') || t.includes('คอมพิวเตอร์')));
});

test('discoverSkillResources indexes nested leadership methods for creative-unit-lead', async () => {
  const catalog = await discoverSkillResources(root, 'skills/creative/creative-unit-lead/SKILL.md');
  assert.ok(catalog.references.length >= 16, `expected >= 16 references, got ${catalog.references.length}`);
  assert.ok(catalog.references.some(r => r.path === 'references/leadership/README.md'));
  assert.ok(catalog.references.some(r => r.path === 'references/leadership/lean-creative-operations.md'));
  assert.ok(catalog.references.some(r => r.path === 'references/leadership/adaptive-leadership.md'));
  assert.ok(catalog.references.some(r => r.path === 'references/leadership/bottleneck-management.md'));

  const bundle = await selectSkillBundle(
    root,
    'skills/creative/creative-unit-lead/SKILL.md',
    'Creative Leadership Intelligence และบริหารคิวงานออกแบบ',
    {
      skillName: 'creative-unit-lead',
      mode: 'chat',
    },
  );
  assert.ok(bundle.availableResources.references.includes('references/leadership/README.md'));
  assert.match(bundle.manifestText, /references\/leadership\/README\.md/);
});

test('discoverSkillResources indexes references, template and examples for step-copywriting', async () => {
  const catalog = await discoverSkillResources(root, 'skills/creative/step-copywriting/SKILL.md');
  for (const ref of [
    'references/copy-ai-tells.md',
    'references/headline-and-page-patterns.md',
    'references/visual-and-video.md',
    'references/campaign-ideation-playbooks.md',
    'references/content-arc-and-team.md',
    'references/quality-and-handoff-gates.md',
  ]) {
    assert.ok(
      catalog.references.some(r => r.path === ref),
      `missing ${ref}`,
    );
  }
  assert.equal(catalog.templates.length, 1);
  assert.equal(catalog.examples.length, 4);
  assert.ok(catalog.templates.some(t => t.path === 'templates/handoff-brief-template.md'));
  assert.ok(catalog.examples.some(e => e.path === 'examples/handoff-brief-synthetic.md'));
  assert.ok(catalog.examples.some(e => e.path === 'examples/campaign-ideation-synthetic.md'));
  assert.ok(catalog.examples.some(e => e.path === 'examples/program-landing-page.md'));

  const bundle = await selectSkillBundle(
    root,
    'skills/creative/step-copywriting/SKILL.md',
    'ช่วยแตกข่าว PR 3 มุมและทำ Graphic Handoff Brief ล็อกต้นน้ำให้ทีมกราฟิก',
    {
      skillName: 'step-copywriting',
      mode: 'draft',
    },
  );
  assert.ok(bundle.preloadedPaths.includes('templates/handoff-brief-template.md'));
  assert.match(bundle.manifestText, /references\/campaign-ideation-playbooks\.md/);
});
