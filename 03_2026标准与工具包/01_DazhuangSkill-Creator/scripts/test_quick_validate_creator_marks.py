#!/usr/bin/env python3
"""Regression test: creator-only scaffold hints are marked and strict mode blocks them."""

from __future__ import annotations

import re
import subprocess
import sys
import tempfile
from pathlib import Path


def run(cmd: list[str], cwd: Path) -> subprocess.CompletedProcess[str]:
    return subprocess.run(cmd, cwd=str(cwd), capture_output=True, text=True)


def assert_true(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)


def fill_drafted_skill(text: str, keep_creator_lines: bool) -> str:
    """Simulate an author who replaced every TODO but may have forgotten creator hints."""
    text = re.sub(r'^description: .*$', "description: 生成单行 commit message。", text, count=1, flags=re.M)
    lines = []
    for line in text.splitlines():
        if "[TODO" in line:
            continue
        if not keep_creator_lines and "[creator:" in line:
            continue
        lines.append(line)
        if line.startswith("## Step"):
            lines.append("- 按这一步的要求执行。")
    lines.insert(lines.index("# 规则") + 1, "- 默认只输出一行。")
    return "\n".join(lines) + "\n"


def main() -> int:
    root = Path(__file__).resolve().parents[1]
    validator = str(root / "scripts" / "quick_validate.py")

    with tempfile.TemporaryDirectory(prefix="quick_validate_creator_marks_test_") as tmp:
        out = Path(tmp)
        skill_dir = out / "creator-mark-sample"
        created = run(
            [
                sys.executable,
                str(root / "scripts" / "init_skill.py"),
                "creator-mark-sample",
                "--path",
                str(out),
                "--memory-mode",
                "off",
                "--force-memory-off",
            ],
            cwd=root,
        )
        assert_true(created.returncode == 0, "scaffold creation should pass")

        skill_md = skill_dir / "SKILL.md"
        scaffold = skill_md.read_text(encoding="utf-8")
        assert_true("[creator:" in scaffold, "scaffold should mark creator-only hints")
        for line in scaffold.splitlines():
            assert_true(
                "不需要就不要加" not in line or "[creator:" in line,
                "section-choice hint should only appear as a creator-marked line",
            )

        skill_md.write_text(fill_drafted_skill(scaffold, keep_creator_lines=True), encoding="utf-8")
        leftover = run([sys.executable, validator, str(skill_dir), "--strict"], cwd=root)
        leftover_output = leftover.stdout + leftover.stderr
        assert_true(leftover.returncode != 0, "strict should fail while creator hints remain")
        assert_true("creator" in leftover_output, "strict output should name the creator hint")

        skill_md.write_text(fill_drafted_skill(scaffold, keep_creator_lines=False), encoding="utf-8")
        clean = run([sys.executable, validator, str(skill_dir), "--strict"], cwd=root)
        assert_true(clean.returncode == 0, f"strict should pass once creator hints are removed: {clean.stdout}")

        inline_mention = skill_dir / "SKILL.md"
        inline_mention.write_text(
            inline_mention.read_text(encoding="utf-8").replace(
                "- 默认只输出一行。", "- 默认只输出一行。不要留下 `[creator: …]` 行。"
            ),
            encoding="utf-8",
        )
        quoted = run([sys.executable, validator, str(skill_dir), "--strict"], cwd=root)
        assert_true(quoted.returncode == 0, "a marker quoted in inline code should not count as a leftover")

    print("PASS: quick validate creator marks regression test")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
