#!/usr/bin/env python3
"""Deterministic quality gate audit for underdog-creative-ops (Gate 5).

Checks generated creative copy, stop-gate questions, graphic handoff briefs,
and two-tone lead critique scripts against the rules in
`references/github-quality-and-visual-gates.md`.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any

BANNED_AI_PHRASES: tuple[str, ...] = (
    # Thai AI slop & cliché tells
    "ในยุคที่ทุกอย่างเปลี่ยนแปลงอย่างรวดเร็ว",
    "ในโลกยุคดิจิทัลที่แข่งขันกันสูง",
    "ยกระดับประสบการณ์",
    "สัมผัสประสบการณ์ใหม่",
    "ปฏิวัติวงการ",
    "ปลดล็อกศักยภาพ",
    "ตอบโจทย์ทุกไลฟ์สไตล์",
    "ตอบโจทย์ทุกความต้องการ",
    "ครบจบในที่เดียว",
    "ก้าวข้ามทุกขีดจำกัด",
    "ไร้ขีดจำกัด",
    "ก้าวไปอีกขั้น",
    "สรุปได้ว่า",
    "เรียกได้ว่า",
    # English AI slop tells
    "in today's fast-paced world",
    "game-changer",
    "unlock your potential",
    "elevate your experience",
    "delve into",
    "rich tapestry",
    "seamlessly integrate",
)

BANNED_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "ไม่เพียงแต่...เท่านั้น แต่ยัง",
        re.compile(r"ไม่เพียงแต่.{1,80}?เท่านั้น\s*แต่ยัง"),
    ),
)

QUESTION_LINE_RE = re.compile(r"^\s*(?:\d+[\.\)]|[-*])\s+.+\?", re.MULTILINE)


def detect_mode(text: str) -> str:
    lower = text.lower()
    if (
        "graphic handoff brief" in lower
        or "ใบส่งงานล็อกต้นน้ำ" in text
        or ("rough layout check" in lower and "cta" in lower)
    ):
        return "handoff"
    if "โทนที่ 1" in text or "โทนที่ 2" in text or "กฎกาต้มน้ำ" in text:
        return "critique"
    question_count = len(QUESTION_LINE_RE.findall(text))
    if question_count > 0 and len(text) < 900 and "ทางเลือกที่" not in text:
        return "stop"
    return "copy"


def find_banned_phrases(text: str) -> list[str]:
    lower = text.lower()
    hits: list[str] = []
    for phrase in BANNED_AI_PHRASES:
        if phrase.lower() in lower:
            hits.append(phrase)
    for label, pattern in BANNED_PATTERNS:
        if pattern.search(text):
            hits.append(label)
    return hits


def audit_text(text: str, mode: str = "auto") -> dict[str, Any]:
    resolved_mode = detect_mode(text) if mode == "auto" else mode
    violations: list[str] = []
    warnings: list[str] = []

    banned = find_banned_phrases(text)
    if banned:
        violations.append(
            "Found banned AI slop phrase(s): " + ", ".join(banned)
        )

    if resolved_mode == "stop":
        q_count = len(QUESTION_LINE_RE.findall(text))
        if q_count == 0:
            violations.append("Stop-gate output should ask 1-3 clear discovery questions.")
        elif q_count > 3:
            violations.append(f"Stop-gate exceeds 3 questions limit (found {q_count}).")
        if re.search(r"(?:ไอเดียที่\s*1|แคมเปญแนะนำ|Option\s*1)", text, re.IGNORECASE):
            violations.append("Stop-gate must not dump premature ideas before human seed / brief lock.")

    elif resolved_mode == "handoff":
        lower = text.lower()
        checks = (
            ("Headline / พาดหัว", "headline" in lower or "พาดหัว" in text),
            ("Sub-headline / คำขยายรอง", "sub-headline" in lower or "คำขยายรอง" in text or "คำเสริม" in text),
            ("CTA", "cta" in lower or "ทางไปต่อ" in text),
            ("5-minute Rough Layout Check", "5 นาที" in text or "rough layout check" in lower),
        )
        missing = [label for label, ok in checks if not ok]
        if missing:
            violations.append("Handoff brief missing required lock field(s): " + ", ".join(missing))

    elif resolved_mode == "critique":
        has_t1 = "โทนที่ 1" in text
        has_t2 = "โทนที่ 2" in text
        if not (has_t1 and has_t2):
            missing = []
            if not has_t1:
                missing.append("โทนที่ 1")
            if not has_t2:
                missing.append("โทนที่ 2")
            violations.append("Critique output must include both Thai scripts: missing " + ", ".join(missing))

    if len(text.strip()) < 20:
        warnings.append("Output is unusually short (< 20 chars).")

    return {
        "passed": len(violations) == 0,
        "mode": resolved_mode,
        "violations": violations,
        "warnings": warnings,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Deterministic Gate 5 audit for underdog-creative-ops outputs."
    )
    parser.add_argument(
        "input_file",
        nargs="?",
        help="Markdown/text file to audit (reads UTF-8 stdin if omitted or '-')",
    )
    parser.add_argument(
        "--mode",
        choices=("auto", "stop", "handoff", "critique", "copy"),
        default="auto",
        help="Validation mode (default: auto-detect)",
    )
    parser.add_argument(
        "--json",
        action="store_true",
        help="Emit JSON result",
    )
    args = parser.parse_args(argv)

    if args.input_file and args.input_file != "-":
        text = Path(args.input_file).read_text(encoding="utf-8")
    else:
        if hasattr(sys.stdin, "reconfigure"):
            sys.stdin.reconfigure(encoding="utf-8")
        text = sys.stdin.read()

    result = audit_text(text, mode=args.mode)
    if args.json:
        print(json.dumps(result, ensure_ascii=False, indent=2))
    else:
        status = "PASS" if result["passed"] else "FAIL"
        print(f"[{status}] mode={result['mode']}")
        for item in result["violations"]:
            print(f"  ERROR: {item}")
        for item in result["warnings"]:
            print(f"  WARN: {item}")

    return 0 if result["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
