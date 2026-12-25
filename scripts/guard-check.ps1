# Zero-tier deterministic guard check script for ai-skill-course
# No hardcoded local paths; uses git rev-parse and temp GIT_INDEX_FILE (leaves zero commits).

$ErrorActionPreference = 'Stop'

$repoRoot = (git rev-parse --show-toplevel).Trim()
$gitCommonDir = (git rev-parse --git-common-dir).Trim()
if (-not [System.IO.Path]::IsPathRooted($gitCommonDir)) {
  $gitCommonDir = [System.IO.Path]::GetFullPath((Join-Path $repoRoot $gitCommonDir))
}

$preCommitHook = Join-Path $gitCommonDir 'hooks\pre-commit'
$gitExe = (Get-Command git).Source
$gitRoot = Split-Path (Split-Path $gitExe -Parent) -Parent
$shPath = Join-Path $gitRoot 'bin\sh.exe'
if (-not (Test-Path $shPath)) {
  $shPath = Join-Path $gitRoot 'usr\bin\sh.exe'
}

$results = @()
$hasFail = $false

function Add-Check {
  param([string]$Name, [string]$Status, [string]$Detail)
  $script:results += [PSCustomObject]@{ Check = $Name; Status = $Status; Detail = $Detail }
  if ($Status -eq '失败') { $script:hasFail = $true }
  Write-Output ("[{0}] {1} - {2}" -f $Status, $Name, $Detail)
}

Push-Location $repoRoot
try {
  # 1. gitignore must not match any tracked files
  $ignoredTracked = @(git -c core.quotepath=false ls-files -ci --exclude-standard)
  if ($ignoredTracked.Count -eq 0) {
    Add-Check '1.gitignore无误伤已跟踪文件' '成功' 'git ls-files -ci --exclude-standard 为空'
  } else {
    Add-Check '1.gitignore无误伤已跟踪文件' '失败' ("命中 $($ignoredTracked.Count) 个已跟踪文件: " + ($ignoredTracked[0..([Math]::Min(2,$ignoredTracked.Count-1))] -join ', '))
  }

  # 2. No tracked file > 2MB (excluding explicit legacy allowlist) or video extension
  $maxBytes = 2097152
  $videoPattern = '\.(mp4|mov|wav|m4v|avi|mkv)$'
  $allowlistPath = Join-Path $repoRoot 'scripts\guard-legacy-allowlist.txt'
  $allowlist = @()
  if (Test-Path -LiteralPath $allowlistPath) {
    $allowlist = @(
      [System.IO.File]::ReadAllLines($allowlistPath, [System.Text.Encoding]::UTF8) |
        ForEach-Object { $_.Trim() } |
        Where-Object { $_ -and -not $_.StartsWith('#') }
    )
  }
  $badFiles = @()
  $exemptedCount = 0
  $staleAllowlist = @()
  $trackedSet = @{}
  foreach ($f in (git -c core.quotepath=false ls-files)) {
    $trackedSet[$f] = $true
    if ($f -imatch $videoPattern) {
      $badFiles += "video:$f"
      continue
    }
    $full = Join-Path $repoRoot $f
    if (Test-Path -LiteralPath $full) {
      $len = (Get-Item -LiteralPath $full).Length
      if ($len -gt $maxBytes) {
        if ($allowlist -contains $f) {
          $exemptedCount++
        } else {
          $badFiles += ("size:{0}({1}KB)" -f $f, [int]($len/1024))
        }
      } elseif ($allowlist -contains $f) {
        $staleAllowlist += $f
      }
    }
  }
  foreach ($af in $allowlist) {
    if (-not $trackedSet.ContainsKey($af)) {
      $staleAllowlist += $af
    }
  }
  if ($badFiles.Count -eq 0) {
    $detail = if ($exemptedCount -gt 0) {
      "全仓0视频；其余均<=2MB（豁免 $exemptedCount 个旧站文件：scripts/guard-legacy-allowlist.txt）"
    } else {
      "全部受跟踪文件符合体积与扩展名红线"
    }
    if ($staleAllowlist.Count -gt 0) {
      $detail += "；提示：可从清单移除($($staleAllowlist -join ', '))"
    }
    Add-Check '2.受跟踪文件<=2MB且无视频' '成功' $detail
  } else {
    Add-Check '2.受跟踪文件<=2MB且无视频' '失败' ($badFiles -join '; ')
  }

  # 3. Pre-commit hook smoke suite using isolated temp GIT_INDEX_FILE
  if (-not (Test-Path $preCommitHook)) {
    Add-Check '3.pre-commit冒烟套件' '失败' '找不到 .git/hooks/pre-commit'
  } elseif (-not (Test-Path $shPath)) {
    Add-Check '3.pre-commit冒烟套件' '失败' '找不到 Git 自带 sh.exe'
  } else {
    $tempIndex = Join-Path ([System.IO.Path]::GetTempPath()) ("guard-idx-" + [guid]::NewGuid().ToString('N'))
    $smokeDir = '.guard-smoke-tmp'
    $nmExisted = Test-Path (Join-Path $repoRoot 'node_modules')
    $nmSmokeFile = 'node_modules/.guard-smoke-x'
    $prevIndex = $env:GIT_INDEX_FILE

    $smokeCases = @()
    $hookElapsedMs = $null

    function Invoke-HookOnFile {
      param([string]$RelPath, [switch]$ForceAdd, [switch]$Measure)
      $env:GIT_INDEX_FILE = $tempIndex
      $prevEap = $ErrorActionPreference
      $ErrorActionPreference = 'Continue'
      try {
        & git read-tree HEAD 2>&1 | Out-Null
        if ($ForceAdd) {
          & git add -f -- $RelPath 2>&1 | Out-Null
        } else {
          & git add -- $RelPath 2>&1 | Out-Null
        }
        if ($Measure) {
          $sw = Measure-Command { & $shPath $preCommitHook 2>&1 | Out-Null }
          $code = $LASTEXITCODE
          return @{ Code = $code; Ms = [Math]::Round($sw.TotalMilliseconds, 1) }
        } else {
          & $shPath $preCommitHook 2>&1 | Out-Null
          return @{ Code = $LASTEXITCODE; Ms = 0 }
        }
      } finally {
        $ErrorActionPreference = $prevEap
      }
    }

    try {
      New-Item -ItemType Directory -Force -Path (Join-Path $repoRoot $smokeDir) | Out-Null

      # 3a. 2.5MB file -> must block
      $bigPath = Join-Path $repoRoot "$smokeDir/big.bin"
      $bytes = New-Object byte[] (2621440)
      [System.IO.File]::WriteAllBytes($bigPath, $bytes)
      $r = Invoke-HookOnFile "$smokeDir/big.bin"
      $smokeCases += @{ Name = '2.5MB大文件'; Pass = ($r.Code -ne 0); Code = $r.Code }

      # 3b. a.mp4 -> must block
      $mp4Path = Join-Path $repoRoot "$smokeDir/a.mp4"
      [System.IO.File]::WriteAllText($mp4Path, 'dummy')
      $r = Invoke-HookOnFile "$smokeDir/a.mp4" -ForceAdd
      $smokeCases += @{ Name = 'a.mp4视频'; Pass = ($r.Code -ne 0); Code = $r.Code }

      # 3c. node_modules/x -> must block
      New-Item -ItemType Directory -Force -Path (Join-Path $repoRoot 'node_modules') | Out-Null
      [System.IO.File]::WriteAllText((Join-Path $repoRoot $nmSmokeFile), 'dummy')
      $r = Invoke-HookOnFile $nmSmokeFile -ForceAdd
      $smokeCases += @{ Name = 'node_modules路径'; Pass = ($r.Code -ne 0); Code = $r.Code }

      # 3d. local absolute path (dynamically assembled to avoid literal match in script)
      $localPathSample = 'E:' + '\' + [char]0x4E2A + [char]0x4EBA + '\x'
      $pathFile = Join-Path $repoRoot "$smokeDir/path.txt"
      [System.IO.File]::WriteAllText($pathFile, "sample=$localPathSample`n", (New-Object System.Text.UTF8Encoding($false)))
      $r = Invoke-HookOnFile "$smokeDir/path.txt"
      $smokeCases += @{ Name = '本机绝对路径'; Pass = ($r.Code -ne 0); Code = $r.Code }

      # 3e. fake ghp token (dynamically assembled)
      $tokSample = 'gh' + 'p_' + ('a' * 36)
      $tokFile = Join-Path $repoRoot "$smokeDir/tok.txt"
      [System.IO.File]::WriteAllText($tokFile, "token=$tokSample`n", (New-Object System.Text.UTF8Encoding($false)))
      $r = Invoke-HookOnFile "$smokeDir/tok.txt"
      $smokeCases += @{ Name = '明文Token'; Pass = ($r.Code -ne 0); Code = $r.Code }

      # 3f. normal small file -> must pass + measure latency
      $okFile = Join-Path $repoRoot "$smokeDir/ok.txt"
      [System.IO.File]::WriteAllText($okFile, "hello clean world`n", (New-Object System.Text.UTF8Encoding($false)))
      $r = Invoke-HookOnFile "$smokeDir/ok.txt" -Measure
      $hookElapsedMs = $r.Ms
      $smokeCases += @{ Name = '正常小文件放行'; Pass = ($r.Code -eq 0); Code = $r.Code }

      $failedCases = @($smokeCases | Where-Object { -not $_.Pass })
      if ($failedCases.Count -eq 0) {
        Add-Check '3.pre-commit冒烟套件' '成功' ("6/6全部命中(" + (($smokeCases | ForEach-Object { "$($_.Name):exit=$($_.Code)" }) -join ', ') + ")")
      } else {
        Add-Check '3.pre-commit冒烟套件' '失败' ("失败项: " + (($failedCases | ForEach-Object { "$($_.Name):exit=$($_.Code)" }) -join ', '))
      }

      # 4. Hook latency check (target <=300ms, fail if >1000ms)
      if ($hookElapsedMs -le 300) {
        Add-Check '4.pre-commit耗时统计' '成功' ("实测 ${hookElapsedMs} ms (<=300ms 目标内)")
      } elseif ($hookElapsedMs -le 1000) {
        Add-Check '4.pre-commit耗时统计' '成功' ("实测 ${hookElapsedMs} ms (>300ms但<=1000ms阈值)")
      } else {
        Add-Check '4.pre-commit耗时统计' '失败' ("实测 ${hookElapsedMs} ms (超过1000ms阈值)")
      }
    } finally {
      if ($null -eq $prevIndex) {
        Remove-Item Env:GIT_INDEX_FILE -ErrorAction SilentlyContinue
      } else {
        $env:GIT_INDEX_FILE = $prevIndex
      }
      Remove-Item -LiteralPath $tempIndex -Force -ErrorAction SilentlyContinue
      Remove-Item -LiteralPath (Join-Path $repoRoot $smokeDir) -Recurse -Force -ErrorAction SilentlyContinue
      Remove-Item -LiteralPath (Join-Path $repoRoot $nmSmokeFile) -Force -ErrorAction SilentlyContinue
      if (-not $nmExisted) {
        Remove-Item -LiteralPath (Join-Path $repoRoot 'node_modules') -Recurse -Force -ErrorAction SilentlyContinue
      }
    }
  }

  # 5. pre-push hook synthetic stdin test (protected refs, tags, public-repo push-ban, non-GitHub allow)
  $prePushHook = Join-Path $gitCommonDir 'hooks\pre-push'
  $headSha = (git rev-parse HEAD).Trim()
  $remoteUrl = (git remote get-url origin).Trim()
  $localSmokeUrl = 'file:///tmp/guard-local-smoke.git'
  $zeroSha = '0000000000000000000000000000000000000000'
  $prevAllow = $env:ALLOW_LIVE_PUSH
  $prevEap2 = $ErrorActionPreference
  Remove-Item Env:ALLOW_LIVE_PUSH -ErrorAction SilentlyContinue
  $ErrorActionPreference = 'Continue'
  try {
    if (-not (Test-Path $prePushHook)) {
      Add-Check '5.pre-push拦截保护分支与公开仓推送' '失败' '找不到 .git/hooks/pre-push'
    } elseif (-not (Test-Path $shPath)) {
      Add-Check '5.pre-push拦截保护分支与公开仓推送' '失败' '找不到 Git 自带 sh.exe'
    } else {
      $lineGhPages = "refs/heads/work-pc/v2 $headSha refs/heads/gh-pages $zeroSha"
      $outGhPages = ($lineGhPages | & $shPath $prePushHook origin $remoteUrl 2>&1 | Out-String)
      $codeGhPages = $LASTEXITCODE
      $okGhPages = ($codeGhPages -ne 0 -and $outGhPages -match 'PRE-PUSH BLOCKED' -and $outGhPages -match 'refs/heads/gh-pages')

      $lineMain = "refs/heads/work-pc/v2 $headSha refs/heads/main $zeroSha"
      $outMain = ($lineMain | & $shPath $prePushHook guard-local $localSmokeUrl 2>&1 | Out-String)
      $codeMain = $LASTEXITCODE
      $okMain = ($codeMain -ne 0 -and $outMain -match 'PRE-PUSH BLOCKED' -and $outMain -match 'refs/heads/main')

      $lineTag = "refs/tags/v0.0.0-guard-smoke $headSha refs/tags/v0.0.0-guard-smoke $zeroSha"
      $outTag = ($lineTag | & $shPath $prePushHook guard-local $localSmokeUrl 2>&1 | Out-String)
      $codeTag = $LASTEXITCODE
      $okTag = ($codeTag -ne 0 -and $outTag -match 'PRE-PUSH BLOCKED' -and $outTag -match 'refs/tags/')

      $linePublic = "refs/heads/work-pc/v2 $headSha refs/heads/work-pc/v2 $zeroSha"
      $outPublic = ($linePublic | & $shPath $prePushHook origin $remoteUrl 2>&1 | Out-String)
      $codePublic = $LASTEXITCODE
      $okPublic = ($codePublic -ne 0 -and $outPublic -match 'PRE-PUSH BLOCKED' -and $outPublic -match 'public repository|Cannot verify repository visibility')

      $lineLocalPass = "refs/heads/work-pc/v2 $headSha refs/heads/work-pc/v2 $zeroSha"
      $outLocalPass = ($lineLocalPass | & $shPath $prePushHook guard-local $localSmokeUrl 2>&1 | Out-String)
      $codeLocalPass = $LASTEXITCODE
      $okLocalPass = ($codeLocalPass -eq 0)

      if ($okGhPages -and $okMain -and $okTag -and $okPublic -and $okLocalPass) {
        Add-Check '5.pre-push拦截保护分支与公开仓推送' '成功' "5/5命中(gh-pages拦截:exit=$codeGhPages, main拦截:exit=$codeMain, tag拦截:exit=$codeTag, public origin拦截:exit=$codePublic, 非GitHub非保护分支放行:exit=$codeLocalPass)"
      } else {
        Add-Check '5.pre-push拦截保护分支与公开仓推送' '失败' ("gh-pages=$okGhPages(exit=$codeGhPages); main=$okMain(exit=$codeMain); tag=$okTag(exit=$codeTag); publicOrigin=$okPublic(exit=$codePublic out=" + ($outPublic.Trim() -replace '\s+',' ') + "); localPass=$okLocalPass(exit=$codeLocalPass)")
      }
    }
  } finally {
    $ErrorActionPreference = $prevEap2
    if ($null -ne $prevAllow) { $env:ALLOW_LIVE_PUSH = $prevAllow }
  }

  # 6. origin/gh-pages must remain at b3bb92e
  $remoteLine = (& git ls-remote origin refs/heads/gh-pages 2>&1 | Out-String).Trim()
  if ($remoteLine -match '^(7967132|b3bb92e)') {
    Add-Check '6.远端gh-pages基线锁定' '成功' ($remoteLine -replace '\s+',' ')
  } else {
    Add-Check '6.远端gh-pages基线锁定' '失败' ("预期 7967132* (或 b3bb92e*), 实际: $remoteLine")
  }
} finally {
  Pop-Location
}

if ($hasFail) {
  Write-Output 'SUMMARY: 失败 (存在未通过安检项)'
  exit 1
} else {
  Write-Output 'SUMMARY: 成功 (全部安检项通过)'
  exit 0
}
