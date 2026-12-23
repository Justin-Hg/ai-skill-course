#!/usr/bin/env python3
"""Canonical registry validator, single-source HTML injector, and catalog generator.

Reads registry.json + registry.schema.json (zero external dependencies):
1. Validates registry.json against registry.schema.json using a strict stdlib validator.
2. Enforces bidirectional integrity across disk directories, page <title>s, and #lesson=/step- deep links.
3. Injects canonical two-system cards into index.html and 4-tab workflows into playbook/index.html.
4. Generates compact UTF-8 00_全院课程总索引.md and scans all governed files for privacy leaks.
"""

from __future__ import annotations

import html as html_lib
import json
import pathlib
import re
import sys
import urllib.parse

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent
REGISTRY_PATH = REPO_ROOT / "registry.json"
SCHEMA_PATH = REPO_ROOT / "registry.schema.json"
OUTPUT_PATH = REPO_ROOT / "00_全院课程总索引.md"
BASE_URL = "https://justin-hg.github.io/ai-skill-course"
SKIP_ROOT_DIRS = {".git", ".github", "scripts", "00_场景抽屉", "01_速查与口令", "02_课程讲义_按用途阶段", "03_2026标准与工具包"}

PRIVACY_RE = re.compile(r"[A-Za-z]:\\(?:Users|个人|Work|Program Files)|ghp_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{30,}")
TERM_RE = re.compile(r"`([A-Za-z0-9][A-Za-z0-9 ._/+-]{1,36})`")
TERM_IGNORE = {"text", "bash", "json", "md", "html", "py", "ps1", "main", "gh-pages", "index.html", "README.md"}


def read_text(path: pathlib.Path) -> str:
    return path.read_text(encoding="utf-8")


def validate_schema(data: object, schema: dict, path: str = "$") -> None:
    """Strict pure-stdlib validator for our Draft 2020-12 JSON Schema subset."""
    expected_type = schema.get("type")
    if expected_type == "object":
        if not isinstance(data, dict):
            raise RuntimeError(f"Schema error at {path}: expected object")
        for req in schema.get("required", []):
            if req not in data:
                raise RuntimeError(f"Schema error at {path}: missing required key {req!r}")
        props = schema.get("properties", {})
        if schema.get("additionalProperties") is False:
            extra = set(data.keys()) - set(props.keys())
            if extra:
                raise RuntimeError(f"Schema error at {path}: unexpected keys {sorted(extra)}")
        for k, v in data.items():
            if k in props:
                validate_schema(v, props[k], f"{path}.{k}")
    elif expected_type == "array":
        if not isinstance(data, list):
            raise RuntimeError(f"Schema error at {path}: expected array")
        if "minItems" in schema and len(data) < schema["minItems"]:
            raise RuntimeError(f"Schema error at {path}: length {len(data)} < minItems {schema['minItems']}")
        if "items" in schema:
            for idx, item in enumerate(data):
                validate_schema(item, schema["items"], f"{path}[{idx}]")
    elif expected_type == "string":
        if not isinstance(data, str):
            raise RuntimeError(f"Schema error at {path}: expected string")
        if "enum" in schema and data not in schema["enum"]:
            raise RuntimeError(f"Schema error at {path}: {data!r} not in enum {schema['enum']}")
        if "pattern" in schema and not re.search(schema["pattern"], data):
            raise RuntimeError(f"Schema error at {path}: {data!r} does not match pattern {schema['pattern']!r}")
    elif expected_type == "integer":
        if not isinstance(data, int) or isinstance(data, bool):
            raise RuntimeError(f"Schema error at {path}: expected integer")
    elif expected_type == "boolean":
        if not isinstance(data, bool):
            raise RuntimeError(f"Schema error at {path}: expected boolean")


def load_and_validate_registry() -> dict:
    if not REGISTRY_PATH.exists() or not SCHEMA_PATH.exists():
        raise RuntimeError("Missing registry.json or registry.schema.json at repo root")
    schema = json.loads(read_text(SCHEMA_PATH))
    reg = json.loads(read_text(REGISTRY_PATH))
    validate_schema(reg, schema)

    # Cross-reference checks: system_ids, disk dirs, page titles, deep link targets, staging file
    sys_ids = {s["id"] for s in reg["systems"]}
    reg_dirs = set()
    for mod in reg["modules"]:
        if mod["system_id"] not in sys_ids:
            raise RuntimeError(f"Module {mod['id']!r} references unknown system_id {mod['system_id']!r}")
        reg_dirs.add(mod["dir"])
        idx = REPO_ROOT / mod["dir"] / "index.html"
        if not idx.exists():
            raise RuntimeError(f"Module {mod['id']!r} missing index.html at {mod['dir']}/index.html")
        if not mod["frozen_content"]:
            m = re.search(r"<title>(.*?)</title>", read_text(idx), re.S | re.I)
            page_title = re.sub(r"\s+", " ", m.group(1)).strip() if m else ""
            if mod["title"] not in page_title:
                raise RuntimeError(f"Title mismatch in {mod['dir']}/index.html: got {page_title!r}, expected {mod['title']!r}")

    disk_dirs = {
        d.name for d in REPO_ROOT.iterdir()
        if d.is_dir() and not d.name.startswith(".") and d.name not in SKIP_ROOT_DIRS and (d / "index.html").exists()
    }
    if reg_dirs != disk_dirs:
        raise RuntimeError(f"Registry/disk academy mismatch: registry={sorted(reg_dirs)} vs disk={sorted(disk_dirs)}")

    # Verify every workflow deep-link target exists as a real DOM element in target HTML
    html_cache: dict[str, str] = {}
    for wf in reg["workflows"]:
        for ref in wf["refs"]:
            mdir = ref["module_dir"]
            if mdir not in html_cache:
                html_cache[mdir] = read_text(REPO_ROOT / mdir / "index.html")
            target = ref["target"]
            if target.startswith("lesson="):
                pid = target.split("=", 1)[1]
                if f'id="panel-{pid}"' not in html_cache[mdir]:
                    raise RuntimeError(f"Broken workflow deep link in {wf['id']}: {mdir} missing id=\"panel-{pid}\"")
            elif target.startswith("step-"):
                if f'id="{target}"' not in html_cache[mdir]:
                    raise RuntimeError(f"Broken workflow anchor in {wf['id']}: {mdir} missing id=\"{target}\"")

    # Verify staging file exists and stays within growth_policy cap
    staging = REPO_ROOT / reg["growth_policy"]["staging_file"]
    if not staging.exists():
        raise RuntimeError(f"Missing staging_file: {reg['growth_policy']['staging_file']}")
    staging_bullets = sum(1 for ln in read_text(staging).splitlines() if ln.lstrip().startswith("- **"))
    if staging_bullets > reg["growth_policy"]["max_staging_items"]:
        print(f"[WARN] Staging pool has {staging_bullets} items (> {reg['growth_policy']['max_staging_items']})", file=sys.stderr)

    return reg


def inject_block(path: pathlib.Path, marker: str, inner_html: str) -> None:
    src = read_text(path)
    start_tag = f"<!-- AUTO:{marker}:START -->"
    end_tag = f"<!-- AUTO:{marker}:END -->"
    pat = re.compile(re.escape(start_tag) + r".*?" + re.escape(end_tag), re.S)
    if not pat.search(src):
        raise RuntimeError(f"Missing anchor markers {start_tag}..{end_tag} in {path.relative_to(REPO_ROOT).as_posix()}")
    replacement = f"{start_tag}\n{inner_html}\n    {end_tag}"
    updated = pat.sub(lambda _: replacement, src, count=1)
    if updated != src:
        path.write_text(updated, encoding="utf-8")


def render_hall_systems(reg: dict) -> str:
    esc = html_lib.escape
    systems = sorted(reg["systems"], key=lambda s: s["order"])
    blocks: list[str] = []
    for sys_item in systems:
        mods = [m for m in reg["modules"] if m["system_id"] == sys_item["id"]]
        is_ind = sys_item["id"] == "independent-academies"
        cls = "sys-block sys-independent" if is_ind else "sys-block"
        cards: list[str] = []
        for idx, mod in enumerate(mods):
            span_style = ' style="grid-column: 1 / -1;"' if (not is_ind and mod["role"] == "orchestration") else ""
            tags_html = "\n".join(f'            <span class="ac-tag">{esc(t)}</span>' for t in mod["tags"])
            cards.append(
                f'      <a class="academy {esc(mod["theme"])}" href="./{esc(mod["dir"])}/index.html"{span_style}>\n'
                f'        <div>\n'
                f'          <div class="ac-top">\n'
                f'            <span class="ac-icon">{esc(mod["icon"])}</span>\n'
                f'            <span class="ac-pill">{esc(mod["pill"])}</span>\n'
                f'          </div>\n'
                f'          <div class="ac-title">{esc(mod["title"])}</div>\n'
                f'          <div class="ac-desc">{esc(mod["description"])}</div>\n'
                f'          <div class="ac-tags">\n{tags_html}\n          </div>\n'
                f'        </div>\n'
                f'        <div class="ac-cta">{esc(mod["cta"])}</div>\n'
                f'      </a>'
            )
        if is_ind:
            cards.append(
                '      <div class="academy future">\n'
                '        <div>\n'
                '          <div class="ac-top">\n'
                '            <span class="ac-icon">➕</span>\n'
                '            <span class="ac-pill">持续扩展位</span>\n'
                '          </div>\n'
                '          <div class="ac-title" style="color:#475569;">更多独立垂直领域（按需建院）</div>\n'
                '          <div class="ac-desc">未来新增剪辑、设计、效率或跨学科专业领域时独立归入此体系，与 AI 工程体系彻底解耦。</div>\n'
                '        </div>\n'
                '      </div>'
            )
        blocks.append(
            f'    <section class="{cls}" aria-label="{esc(sys_item["title"])}">\n'
            f'      <div class="sys-head">\n'
            f'        <div class="sys-title">{esc(sys_item["title"])}</div>\n'
            f'        <span class="sys-badge">{esc(sys_item["badge"])}</span>\n'
            f'      </div>\n'
            f'      <div class="sys-sub">{esc(sys_item["summary"])}</div>\n'
            f'      <div class="grid">\n' + "\n\n".join(cards) + '\n      </div>\n'
            f'    </section>'
        )
    return "\n\n".join(blocks)


def render_playbook_workflows(reg: dict) -> str:
    esc = html_lib.escape
    tabs_html: list[str] = []
    panels_html: list[str] = []
    for idx, wf in enumerate(reg["workflows"]):
        on = " on" if idx == 0 else ""
        tabs_html.append(
            f'        <button type="button" class="wf-tab{on}" data-wf-tab="{esc(wf["id"])}">{esc(wf["short_label"])}</button>'
        )
        stages_li = "\n".join(f'          <li>{esc(st)}</li>' for st in wf["stages"])
        ref_links: list[str] = []
        for r in wf["refs"]:
            if r["module_dir"] == "playbook":
                href = f'#{esc(r["target"])}'
                rcls = "rev-link ai"
            else:
                href = f'../{esc(r["module_dir"])}/index.html#{esc(r["target"])}'
                rcls = "rev-link gh" if r["module_dir"] == "github-guide" else "rev-link ai"
            ref_links.append(f'          <a class="{rcls}" href="{href}">{esc(r["label"])} →</a>')
        pid = f'prompt-{wf["id"]}'
        panels_html.append(
            f'      <div class="wf-panel{on}" data-wf-panel="{esc(wf["id"])}">\n'
            f'        <div class="wf-when"><strong>适用时机：</strong>{esc(wf["when_to_use"])}</div>\n'
            f'        <ul class="wf-stages">\n{stages_li}\n        </ul>\n'
            f'        <div class="prompt-card">\n'
            f'          <div class="prompt-head">\n'
            f'            <span class="prompt-title">📋 {esc(wf["title"])} · 一键复制标准口令</span>\n'
            f'            <button type="button" class="copy-btn" data-copy-target="{esc(pid)}">📋 一键复制</button>\n'
            f'          </div>\n'
            f'          <div id="{esc(pid)}" class="prompt-txt">{esc(wf["prompt"])}</div>\n'
            f'        </div>\n'
            f'        <div class="wf-refs"><span>直达对应原子课：</span>\n' + "\n".join(ref_links) + '\n        </div>\n'
            f'      </div>'
        )
    conflicts_html = "\n".join(
        f'          <div class="wf-conflict-item"><strong>避坑：</strong>{esc(c["conflict"])}<br><strong>正解：</strong>{esc(c["resolution"])}</div>'
        for c in reg["prompt_conflicts"]
    )
    tiers_html = " → ".join(f'{esc(t["level"])} {esc(t["name"])}' for t in reg["growth_policy"]["tiers"])
    return (
        '    <section class="wf-hub" aria-label="4 套场景标准工作流与冲突规避">\n'
        '      <div class="wf-head">\n'
        '        <span class="wf-title">🧭 4 套场景工作流组合（告别一口气粘贴 11 条口令）</span>\n'
        '        <div class="wf-tabs">\n' + "\n".join(tabs_html) + '\n        </div>\n'
        '      </div>\n'
        + "\n".join(panels_html) + '\n'
        '      <details class="wf-details">\n'
        '        <summary>⚠️ 展开查看：5 条口令组合冲突规避 + 持续学习 3 级防膨胀漏斗 ▾</summary>\n'
        '        <div class="wf-conflicts">\n'
        + conflicts_html + '\n'
        f'          <div class="wf-conflict-item" style="border-color:#bbf7d0;"><strong>持续学习 3 级漏斗：</strong>{tiers_html}（素材池满 {reg["growth_policy"]["graduation_threshold"]} 条同类痛点再晋升正式微课）。</div>\n'
        '        </div>\n'
        '      </details>\n'
        '    </section>'
    )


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
        if tok in TERM_IGNORE or ("/" in tok and tok.endswith((".md", ".html", ".py", ".ps1"))):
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


def build_markdown(reg: dict) -> tuple[str, int, int, int]:
    sys_map = {s["id"]: s["title"] for s in reg["systems"]}
    mods = reg["modules"]
    refs = discover_refs()
    groups = discover_lectures()
    total_lectures = sum(len(items) for _, items in groups)

    lines: list[str] = [
        "# 00 · 全院课程总索引（自动扫描生成 · 跨项目按需查课唯一入口）",
        "",
        f"> **说明**：本索引由 [`scripts/build_catalog.py`](./scripts/build_catalog.py) 读取结构化真源 [`registry.json`](./registry.json)（经 [`registry.schema.json`](./registry.schema.json) 校验）自动生成（当前收录 **{len(mods)} 个模块 · {len(refs)} 份协议/速查手册 · {total_lectures} 节课程讲义**）。",
        "",
        "## 给其他项目 AI 的 1 句按需查课口令",
        "",
        "```text",
        f"请先只读取这份轻量课程总索引（{BASE_URL}/00_全院课程总索引.md 或本地 registry.json），按我当前项目卡点精准挑出最相关的 1–2 节讲义或标准工作流再按需读取原文，严禁把整个学堂资料全塞进当前上下文！",
        "```",
        "",
        "---",
        "",
        f"## 一、双体系模块总览（{len(mods)} 个模块）",
        "",
        "| 所属体系 | 规范名称 | 本地入口 | 在线直链 |",
        "| --- | --- | --- | --- |",
    ]
    for mod in mods:
        rel = f"{mod['dir']}/index.html"
        lines.append(f"| {sys_map[mod['system_id']]} | {mod['title']} | [`{rel}`]({md_link(rel)}) | {BASE_URL}/{mod['dir']}/ |")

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

    return "\n".join(lines).rstrip() + "\n", len(mods), len(refs), total_lectures


def verify(content: str, expected_academies: int, expected_refs: int, expected_lectures: int) -> None:
    # 1. Privacy scan on generated catalog + registry/schema + constitution + drawers + hall + playbook
    scan_targets: list[tuple[str, str]] = [
        (OUTPUT_PATH.name, content),
        ("registry.json", read_text(REGISTRY_PATH)),
        ("registry.schema.json", read_text(SCHEMA_PATH)),
        ("index.html", read_text(REPO_ROOT / "index.html")),
        ("playbook/index.html", read_text(REPO_ROOT / "playbook" / "index.html")),
    ]
    for p in list(REPO_ROOT.glob("00_*.md")) + list((REPO_ROOT / "00_场景抽屉").glob("*.md")):
        if p.name != OUTPUT_PATH.name:
            scan_targets.append((p.relative_to(REPO_ROOT).as_posix(), read_text(p)))
    for name, txt in scan_targets:
        bad = PRIVACY_RE.search(txt)
        if bad:
            raise RuntimeError(f"Privacy leak detected in {name}: {bad.group(0)!r}")

    # 2. Verify every relative markdown link in catalog exists on disk (anti-silent-failure count guard)
    links = re.findall(r"\]\(\./([^)]+)\)", content)
    min_expected_links = 3 + expected_academies + expected_refs + expected_lectures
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
        reg = load_and_validate_registry()
        inject_block(REPO_ROOT / "index.html", "HALL_SYSTEMS", render_hall_systems(reg))
        inject_block(REPO_ROOT / "playbook" / "index.html", "PLAYBOOK_WORKFLOWS", render_playbook_workflows(reg))
        content, n_acad, n_ref, n_lec = build_markdown(reg)
        verify(content, n_acad, n_ref, n_lec)
        OUTPUT_PATH.write_text(content, encoding="utf-8")
        kb = OUTPUT_PATH.stat().st_size / 1024
        print(
            f"[OK] Validated registry.json against registry.schema.json | "
            f"Injected index.html + playbook/index.html | "
            f"Generated {OUTPUT_PATH.name} ({kb:.1f} KB | modules={n_acad}, refs={n_ref}, lectures={n_lec}) | "
            f"Verified: 0 broken links/deep-links, 0 missed lectures, 0 privacy leaks"
        )
        return 0
    except Exception as exc:
        print(f"[FAIL] build_catalog.py failed: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
