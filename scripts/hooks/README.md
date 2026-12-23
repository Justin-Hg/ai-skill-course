# Local Git Hooks Installation

Copy versioned hooks into the repository's `.git/hooks/` directory (do **not** set `core.hooksPath`, so hooks keep working across branches that do not contain `scripts/hooks/`):

```powershell
$common = git rev-parse --git-common-dir
Copy-Item scripts/hooks/pre-commit, scripts/hooks/pre-push "$common/hooks/" -Force
```
