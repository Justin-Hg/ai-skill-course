#!/usr/bin/env python3
"""Regression test: strict validation blocks empty steps and prints vague-word hints."""

from __future__ import annotations

import subprocess
import sys
import tempfile
from pathlib import Path


def run(cmd: list[str], cwd: Path) -> subprocess.CompletedProcess[str]:
    return subprocess.run(cmd, cwd=str(cwd), capture_output=True, text=True)


def assert_true(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)


def write_skill(skill_dir: Path, step2_body: str, extra_rule: str = "") -> None:
    skill_dir.mkdir(parents=True, exist_ok=True)
    (skill_dir / "SKILL.md").write_text(
        "---\n"
        "name: empty-step-sample\n"
        "description: 生成单行 commit message。\n"
        "---\n\n"
        "# 规则\n\n"
        "- 默认只输出一行。\n"
        f"{extra_rule}"
        "\n# 工作流程\n\n"
        "## Step 1：读改动\n\n"
        "- 读 diff，找出主改动。\n\n"
        "## Step 2：输出\n\n"
        f"{step2_body}",
        encoding="utf-8",
    )


def main() -> int:
    root = Path(__file__).resolve().parents[1]
    validator = str(root / "scripts" / "quick_validate.py")

    with tempfile.TemporaryDirectory(prefix="quick_validate_empty_step_test_") as tmp:
        skill_dir = Path(tmp) / "empty-step-sample"

        write_skill(skill_dir, "")
        normal = run([sys.executable, validator, str(skill_dir)], cwd=root)
        assert_true(normal.returncode == 0, "default validation should still allow empty steps while drafting")

        strict = run([sys.executable, validator, str(skill_dir), "--strict"], cwd=root)
        strict_output = strict.stdout + strict.stderr
        assert_true(strict.returncode != 0, "strict validation should fail on an empty step")
        assert_true("Step 2" in strict_output, "strict output should name the empty step")

        write_skill(skill_dir, "- 输出 commit message。\n", extra_rule="- 必要时补一段 body。\n")
        hinted = run([sys.executable, validator, str(skill_dir), "--strict"], cwd=root)
        hinted_output = hinted.stdout + hinted.stderr
        assert_true(hinted.returncode == 0, "vague words should only warn, not fail")
        assert_true("[提醒]" in hinted_output and "必要时" in hinted_output, "strict output should flag vague words")

    print("PASS: quick validate empty step and hints regression test")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
