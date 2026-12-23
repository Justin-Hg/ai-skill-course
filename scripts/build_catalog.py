#!/usr/bin/env python3
"""Auto-discover all academies, handbooks, and stage lectures to generate 00_全院课程总索引.md.

Zero hardcoded academy names: future academies (any root dir containing index.html)
and new lecture folders under 02_课程讲义_按用途阶段/ are picked up automatically.
Idempotent, zero external dependencies, and fails with non-zero exit code on any check error.
"""

from __future__ import annotations

import pathlib
import re
import sys
import urllib.parse

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent
OUTPUT_PATH = REPO_ROOT / "00_全院课程总索引.md"
BASE_URL = "https://justin-hg.github.io/ai-skill-course"
SKIP_ROOT_DIRS = {".git", ".github", "scripts", "00_场景抽屉", "01_速查与口令", "02_课程讲义_按用途阶段", "03_2026标准与工具包"}

PRIVACY_RE = re.compile(r"[A-Za-z]:\\(?:Users|个人|Work|Program Files)|ghp_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{30,}")
TERM_RE = re.compile(r"`([A-Za-z0-9][A-Za-z0-9 ._/+-]{1,36})`")
TERM_IGNORE = {"text", "bash", "json", "md", "html", "py", "ps1", "main", "gh-pages", "index.html", "README.md"}


def read_text(path: pathlib.Path) -> str:
    return path.read_text(encoding="utf-8")


def first_heading(text: str, fallback: str) -> str:
    for line in text.splitlines():
        s = line.strip()
        if s.startswith("# "):
            return s[2:].strip()
    return fallback


def extract_terms(text: str, limit: int = 4) -> str:
    seen: list[str] = []
    for m in TERM_RE.finditer(text):
        tok = m.group(1).strip()
        if tok in TERM_IGNORE or "/" in tok and tok.endswith((".md", ".html", ".py", ".ps1")):
            continue
        if len(tok) < 2 or tok.isdigit():
            continue
        if tok.lower() not in {x.lower() for x in seen}:
            seen.append(tok)
        if len(seen) >= limit:
            break
    return " / ".join(f"`{t}`" for t in seen) if seen else "—"


def md_link(rel_posix: str) -> str:
    # Keep UTF-8 Chinese readable for humans & AI (~60% smaller than full percent-encoding),
    # while strictly escaping URL/Markdown-breaking characters (especially literal '%' first!).
    out = rel_posix.replace("%", "%25")
    for ch, rep in ((" ", "%20"), ("(", "%28"), (")", "%29"), ("#", "%23"), ("[", "%5B"), ("]", "%5D")):
        out = out.replace(ch, rep)
    return f"./{out}"


def discover_academies() -> list[tuple[str, str, str]]:
    academies: list[tuple[str, str, str]] = []
    for d in sorted(REPO_ROOT.iterdir(), key=lambda p: p.name.lower()):
        if not d.is_dir() or d.name.startswith(".") or d.name in SKIP_ROOT_DIRS:
            continue
        idx = d / "index.html"
        if not idx.exists():
            continue
        html = read_text(idx)
        m = re.search(r"<title>(.*?)</title>", html, re.S | re.I)
        title = re.sub(r"\s+", " ", m.group(1)).strip() if m else d.name
        academies.append((title, f"{d.name}/index.html", f"{BASE_URL}/{d.name}/"))
    return academies


def discover_refs() -> list[tuple[str, str, str]]:
    refs: list[tuple[str, str, str]] = []
    candidates: list[pathlib.Path] = []
    for p in sorted(REPO_ROOT.glob("00_*.md")):
        if p.name != OUTPUT_PATH.name:
            candidates.append(p)
    for folder in ("00_场景抽屉", "01_速查与口令"):
        fdir = REPO_ROOT / folder
        if fdir.exists():
            candidates.extend(sorted(fdir.glob("*.md")))
    for p in candidates:
        txt = read_text(p)
        rel = p.relative_to(REPO_ROOT).as_posix()
        title = first_heading(txt, p.stem)
        category = "协议与抽屉" if rel.startswith("00_") else "速查与口令"
        refs.append((category, title, rel))
    return refs


def discover_lectures() -> list[tuple[str, list[tuple[str, str, str]]]]:
    groups: list[tuple[str, list[tuple[str, str, str]]]] = []
    lec_root = REPO_ROOT / "02_课程讲义_按用途阶段"
    if lec_root.exists():
        for stage_dir in sorted(lec_root.iterdir(), key=lambda p: p.name):
            if not stage_dir.is_dir() or stage_dir.name.startswith("."):
                continue
            items: list[tuple[str, str, str]] = []
            for p in sorted(stage_dir.glob("*.md"), key=lambda x: x.name):
                txt = read_text(p)
                title = first_heading(txt, p.stem)
                terms = extract_terms(txt)
                rel = p.relative_to(REPO_ROOT).as_posix()
                items.append((title, terms, rel))
            if items:
                groups.append((stage_dir.name, items))

    # Also auto-discover any standalone markdown lectures inside future academy folders
    for d in sorted(REPO_ROOT.iterdir(), key=lambda p: p.name.lower()):
        if not d.is_dir() or d.name.startswith(".") or d.name in SKIP_ROOT_DIRS:
            continue
        if not (d / "index.html").exists():
            continue
        extra_mds = [p for p in sorted(d.rglob("*.md")) if p.name.lower() != "readme.md"]
        if extra_mds:
            items = []
            for p in extra_mds:
                txt = read_text(p)
                items.append((first_heading(txt, p.stem), extract_terms(txt), p.relative_to(REPO_ROOT).as_posix()))
            groups.append((f"{d.name}（独立讲义）", items))

    return groups


def build_markdown() -> tuple[str, int, int, int]:
    academies = discover_academies()
    refs = discover_refs()
    groups = discover_lectures()
    total_lectures = sum(len(items) for _, items in groups)

    lines: list[str] = [
        "# 00 · 全院课程总索引（自动扫描生成 · 跨项目按需查课唯一入口）",
        "",
        f"> **说明**：本索引由 [`scripts/build_catalog.py`](./scripts/build_catalog.py) 自动扫描生成（当前收录 **{len(academies)} 所互动学院 · {len(refs)} 份协议/速查手册 · {total_lectures} 节课程讲义**，已自动跳过第三方参考工具包）。新开学院或新增课程只需重新运行该脚本即可同步刷新，严禁手工复制整库到其他项目。",
        "",
        "## 给其他项目 AI 的 1 句按需查课口令",
        "",
        "```text",
        f"请先只读取这份轻量课程总索引（{BASE_URL}/00_全院课程总索引.md 或本地仓库根目录 00_全院课程总索引.md），按我当前项目卡点精准挑出最相关的 1–2 节讲义或口令再按需读取原文，严禁把整个学堂资料全塞进当前上下文！",
        "```",
        "",
        "---",
        "",
        f"## 一、互动学院总览（自动发现 {len(academies)} 所）",
        "",
        "| 学院名称 | 本地入口 | 在线直链 |",
        "| --- | --- | --- |",
    ]
    for title, rel, url in academies:
        lines.append(f"| {title} | [`{rel}`]({md_link(rel)}) | {url} |")

    lines.extend([
        "",
        f"## 二、协议、场景抽屉与速查手册（{len(refs)} 份）",
        "",
        "| 类别 | 文档标题（点击直达） |",
        "| --- | --- |",
    ])
    for cat, title, rel in refs:
        safe_title = title.replace("|", "｜")
        lines.append(f"| {cat} | [{safe_title}]({md_link(rel)}) |")

    lines.extend([
        "",
        f"## 三、全院分阶段课程讲义总表（自动扫描 {total_lectures} 节）",
        "",
    ])
    for stage_name, items in groups:
        lines.append(f"### {stage_name}（{len(items)} 节）")
        lines.append("")
        lines.append("| 课程讲义（点击直达） | 核心关键词 |")
        lines.append("| --- | --- |")
        for title, terms, rel in items:
            safe_title = title.replace("|", "｜")
            safe_terms = terms.replace("|", "｜")
            lines.append(f"| [{safe_title}]({md_link(rel)}) | {safe_terms} |")
        lines.append("")

    return "\n".join(lines).rstrip() + "\n", len(academies), len(refs), total_lectures


def verify(content: str, expected_academies: int, expected_refs: int, expected_lectures: int) -> None:
    # 1. Privacy scan on generated catalog + top constitution + all drawers
    scan_targets: list[tuple[str, str]] = [(OUTPUT_PATH.name, content)]
    for p in list(REPO_ROOT.glob("00_*.md")) + list((REPO_ROOT / "00_场景抽屉").glob("*.md")):
        if p.name != OUTPUT_PATH.name:
            scan_targets.append((p.relative_to(REPO_ROOT).as_posix(), read_text(p)))
    for name, txt in scan_targets:
        bad = PRIVACY_RE.search(txt)
        if bad:
            raise RuntimeError(f"Privacy leak detected in {name}: {bad.group(0)!r}")

    # 2. Verify every relative markdown link in catalog exists on disk (anti-silent-failure count guard)
    links = re.findall(r"\]\(\./([^)]+)\)", content)
    min_expected_links = 1 + expected_academies + expected_refs + expected_lectures
    if len(links) < min_expected_links:
        raise RuntimeError(f"Link check undercount: found={len(links)} < expected>={min_expected_links}")
    broken = []
    for raw in links:
        decoded = urllib.parse.unquote(raw)
        if not (REPO_ROOT / decoded).exists():
            broken.append(decoded)
    if broken:
        raise RuntimeError(f"Broken relative links ({len(broken)}): {broken[:5]}")

    # 3. Verify relative links inside 00_场景抽屉/*.md resolve on disk
    drawer_dir = REPO_ROOT / "00_场景抽屉"
    if drawer_dir.exists():
        for dp in sorted(drawer_dir.glob("*.md")):
            dlinks = re.findall(r"\]\((\.\.?/[^)]+)\)", read_text(dp))
            for raw in dlinks:
                target = (dp.parent / urllib.parse.unquote(raw)).resolve()
                if not target.exists():
                    raise RuntimeError(f"Broken drawer link in {dp.name}: {raw}")

    # 4. Verify zero missed lectures under 02_课程讲义_按用途阶段/
    disk_lectures = len(list((REPO_ROOT / "02_课程讲义_按用途阶段").rglob("*.md")))
    if expected_lectures < disk_lectures:
        raise RuntimeError(f"Missed lectures: indexed={expected_lectures} < on_disk={disk_lectures}")


def main() -> int:
    try:
        content, n_acad, n_ref, n_lec = build_markdown()
        verify(content, n_acad, n_ref, n_lec)
        OUTPUT_PATH.write_text(content, encoding="utf-8")
        kb = OUTPUT_PATH.stat().st_size / 1024
        print(
            f"[OK] Generated {OUTPUT_PATH.name} ({kb:.1f} KB | "
            f"academies={n_acad}, refs={n_ref}, lectures={n_lec}) | "
            f"Verified: 0 broken links (catalog+drawers), 0 missed lectures, 0 privacy leaks"
        )
        return 0
    except Exception as exc:
        print(f"[FAIL] build_catalog.py failed: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
