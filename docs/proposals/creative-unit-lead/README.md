# Creative Unit Lead — pre-registration proposal

Status: historical design proposal. The registered draft candidate is now in the canonical Skill folder; this snapshot is retained for provenance. It is not approved policy or proof of Pilot readiness. See [registered draft](../../../skills/creative/creative-unit-lead/SKILL.md). Proposed owner CC, with HD (people), AFP (financial authority), QS (quality) and ai-admin review, subject to the actual registry. No real staff records or internal budget data belong in this public repository.

## Need gate
Existing team-weekly-review summarizes evidence but does not recommend a feasible multi-job creative portfolio. Project-plan plans one project; learning-designer designs training; creative-art-director sets visual direction. The new proposed atomic capability is a resource-constrained **unit operating decision** for a queue of jobs, combining skills coverage, capacity, cost and quality. It returns one decision brief; multi-stage execution remains handoffs or a future Playbook, not an autonomous agent.

Baseline failure hypothesis: two concurrent deadlines compete for the only motion-capable designer. A generic answer assigns work by headcount, counts all hours as production, promises both dates, or assumes a vendor can be hired with unapproved funds. Expected: identify role-specific overload, compare scope/date/cost trade-offs, propose a human decision, no approvals. See [synthetic example](examples/weekly-decision.md) and [eval candidates](eval-candidates.json).

## Original proposed contract (historical)
- Name: creative-unit-lead; candidate location skills/creative/creative-unit-lead/SKILL.md.
- Triggers: บริหารหน่วย Creative Design, จัดคิวงานออกแบบทั้งทีม, จัดสรรกำลังทีมกราฟิก, วางแผนคนและงบหน่วยออกแบบ, creative team capacity.
- Anti-triggers: single creative direction, single project Gantt, pure meeting summary, official budget/HR decision; see [draft Skill](SKILL.md).
- Candidate process mapping: inspect existing creative.branding, project.planning and team review entries; do not invent a process ID or grant team access. CC is suggested, not assigned by this proposal.
- Inputs/outputs/authority/tool boundary: in SKILL.md. No new tool, connector or automated actions.
- Registry/router: inspect current manifest/skills.yaml, router-index.yaml, roles, authority and processes; add draft lifecycle and exact mappings only after owner confirmation; verify current inventory/benchmark expectations; do not increase legacy eval debt.
- Move eval-candidates.json to evals/skills/creative-unit-lead.json only after routing expectations are verified; move worked examples with Skill. Regenerate plugin using actual generator, check npm and workspace distribution, update progress and inventory from actual counts. Run npm test, python3 scripts/validate_repo.py, node scripts/build-claude-plugin.mjs --check, same-fixture model comparison and runtime reference-read test before promotion. No main or deployment implied.

## Method provenance
Public [Underdog Unlock SME — ทุนน้อยก็เด่นได้](https://www.youtube.com/watch?v=GkW7H7aGICE) supports idea-led use of limited resources, not a documented unit management framework. Other inspiration: [Design Council framework](https://www.designcouncil.org.uk/resources/framework-for-innovation), [Scrum.org flow guidance](https://www.scrum.org/resources/online-kanban-guide-scrum-teams), [Google team dynamics](https://business.google.com/us/think/future-of-marketing/five-dynamics-effective-team/). These are public descriptions only. Formulas, examples and workflows below are independently authored adaptations; no third-party training materials copied. Review provenance before promotion. PR #492 shared creative methods can be linked once merged and verified; this proposal has no runtime dependency on that PR.

## Contents
- [Draft Skill](SKILL.md)
- [Unit operating methods](references/operating-methods.md)
- [People and skill development](references/people-and-skills.md)
- [Weekly decision template](templates/weekly-decision.md)
- [Worked synthetic example](examples/weekly-decision.md)
- [Candidate evals](eval-candidates.json)

## Phase 2 — DesignOps & creative leadership

เพิ่มเติมจากหลักบริหาร 5 ด้าน: [service portfolio and intake](references/service-portfolio-and-intake.md), [quality and creative review](references/quality-and-creative-review.md), [impact and improvement](references/impact-and-improvement.md), [leadership and delegation](references/leadership-coaching-and-delegation.md), [monthly review](templates/monthly-designops-review.md), [calculation helper](scripts/README.md), [new worked scenario](examples/urgent-change.md).

Public reference sources (read 2026-12-08):
- [GitLab Product Design Manager Workflows](https://handbook.gitlab.com/handbook/upstream-studios/product-design/product-design-manager/) and [Product Designer Workflow](https://handbook.gitlab.com/handbook/upstream-studios/product-design/workflow/): growth conversations, critique and collaboration; product design context adapted, not transplanted.
- [Sourcegraph public handbook / Creative Ops](https://github.com/sourcegraph/handbook/blob/main/content/departments/marketing/creative-ops.md): distinguish strategy and production, coordinate internal/external partners.
- [Atlassian Capacity Planning](https://www.atlassian.com/team-playbook/plays/capacity-planning), [DACI](https://www.atlassian.com/team-playbook/plays/daci), [Team Health Monitor](https://www.atlassian.com/team-playbook/health-monitor): discuss availability, decision roles and team improvement; no official authority or staff scoring derived.
- [NN/g DesignOps Study Guide](https://www.nngroup.com/articles/design-ops-study-guide/) and [REACH Metrics](https://www.nngroup.com/articles/measuring-designops-reach/): measure people/process/craft impact, not output count alone. Our four lenses are not a reproduction of REACH.
- [Open Guide to Kanban](https://kanbanguides.org/open-guide-to-kanban/): flow metrics/forecast and WIP; [Design Council Framework for Innovation](https://www.designcouncil.org.uk/resources/framework-for-innovation): discovery, experimentation and delivery.

All new text, examples, code, decision gates and templates are independently authored adaptations; no external repo code, worksheets, graphics or licensed handbook passages imported. Source licenses not asserted; owner provenance review remains pending. No runtime registration, changes to STeP authority, or dependency on unmerged PR #492.

## Phase 3 — Leadership decision methods

Nine independently authored working references under [leadership selector](references/leadership/README.md): task-specific support, direct constructive feedback, constraints, lean flow, first-principles reasoning, system effects, team contribution, speaking up, and shared creative judgment. Source links are embedded in each reference; the public descriptions reviewed on 2026-12-08 are not licensed training content. Trademarks belong to their respective owners; no certification or source-license grant implied. No assessments, diagrams, proprietary worksheets or third-party text copied. Review provenance with owner before registration.

[Leadership Decision Card](templates/leadership-decision.md) and [synthetic review bottleneck case](examples/leadership-review-bottleneck.md) demonstrate selecting one primary and up to one supporting method. Candidate evals expanded; pre-registration boundary unchanged. No new router/action, personnel data or change to authority. Phase 3 follows merged proposal PR #493, not a live Skill.
