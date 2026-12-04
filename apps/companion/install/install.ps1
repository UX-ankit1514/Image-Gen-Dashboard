# Creative Studio helper app: one-time setup on Windows. The website shows this command, with a connect
# code of your own, under AI Connections > Sign in with ChatGPT. Paste it into PowerShell:
#
#   $env:ACS_CONNECT='https://<site>/#123456'; irm https://<site>/helper/install.ps1 | iex
#
# No admin rights and no copy of the project needed. Everything goes in %USERPROFILE%\.arnifi-companion\app:
#   creative-studio-helper.mjs      the helper, one file (it updates itself from the site on each start)
#   Creative Studio Helper.bat      double-click it to start the helper by hand
#   node\                           Node.js, only when this PC has no Node 22 or newer
# Then the helper starts in this window: it connects this PC to the site, installs ChatGPT's tool (the
# Codex CLI) when it is missing, opens ChatGPT's own sign-in page in the browser and keeps running to
# make the images. From then on "Sign in with ChatGPT" on the website opens it by itself.
#
# Kept to plain ASCII: Windows PowerShell 5.1 may read it in the wrong encoding otherwise.
# Everything runs inside one script block, so nothing is left behind in the PowerShell session and a
# problem never closes the window.
& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'   # Invoke-WebRequest is very slow with its progress bar
  try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { }

  function Say([string]$text) { Write-Host "  $text" }
  function Test-Node([string]$exe) {
    try {
      $v = (& $exe --version | Out-String).Trim()
      return ($v -match '^v(\d+)\.' -and [int]$Matches[1] -ge 22)
    } catch { return $false }
  }

  $tmp = $null
  try {
    Write-Host ''
    Write-Host '  Creative Studio helper: one-time setup'
    Write-Host '  --------------------------------------'
    $line = "$env:ACS_CONNECT".Trim()
    if (-not ($line -match '^(https?://[A-Za-z0-9.-]+(:[0-9]+)?)/?#[0-9]{6}$')) {
      throw 'ACS: Copy the whole command from the website (AI Connections > Sign in with ChatGPT) and paste it again.'
    }
    $site = $Matches[1]
    $app = Join-Path $env:USERPROFILE '.arnifi-companion\app'
    New-Item -ItemType Directory -Force -Path $app | Out-Null
    $tmp = Join-Path ([IO.Path]::GetTempPath()) ('creative-studio-setup-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Force -Path $tmp | Out-Null

    # ---- Node.js 22 or newer: the one this PC has, else a private copy for the helper alone
    $private = Join-Path $app 'node\node.exe'
    $node = $null
    if ((Test-Path $private) -and (Test-Node $private)) { $node = $private }
    if (-not $node -and -not $env:ACS_PRIVATE_NODE) {
      $found = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
      if ($found -and (Test-Node $found.Source)) { $node = $found.Source }
    }
    if (-not $node) {
      Say 'Downloading Node.js for the helper (one time)...'
      $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64' -or $env:PROCESSOR_ARCHITEW6432 -eq 'ARM64') { 'arm64' } else { 'x64' }
      $dist = 'https://nodejs.org/dist/latest-v24.x'
      $sums = Join-Path $tmp 'sums.txt'
      try { Invoke-WebRequest "$dist/SHASUMS256.txt" -OutFile $sums -UseBasicParsing } catch { throw 'ACS: Could not reach nodejs.org. Check your internet connection and paste the command again.' }
      $entry = Get-Content $sums | Where-Object { $_ -match "^[0-9a-f]{64}\s+node-v[0-9.]+-win-$arch\.zip$" } | Select-Object -First 1
      if (-not $entry) { throw 'ACS: Could not find Node.js for this PC on nodejs.org.' }
      $sum, $file = $entry -split '\s+'
      $zip = Join-Path $tmp $file
      try { Invoke-WebRequest "$dist/$file" -OutFile $zip -UseBasicParsing } catch { throw 'ACS: The Node.js download failed. Check your internet connection and paste the command again.' }
      if ((Get-FileHash $zip -Algorithm SHA256).Hash.ToLower() -ne $sum) { throw 'ACS: The Node.js download was damaged. Paste the command again.' }
      $tar = Join-Path $env:SystemRoot 'System32\tar.exe'
      if (Test-Path $tar) {
        & $tar -xf $zip -C $tmp
        if ($LASTEXITCODE -ne 0) { throw 'ACS: Could not unpack Node.js.' }
      } else {
        Expand-Archive $zip -DestinationPath $tmp -Force
      }
      $nodeDir = Join-Path $app 'node'
      if (Test-Path $nodeDir) { Remove-Item $nodeDir -Recurse -Force }
      Move-Item (Join-Path $tmp ($file -replace '\.zip$', '')) $nodeDir
      if (-not (Test-Node $private)) { throw 'ACS: Node.js does not run on this PC. Install Windows updates, then paste the command again.' }
      $node = $private
    }
    Say ('[ok] Node.js ' + (& $node --version | Out-String).Trim())

    # ---- the helper itself
    $helper = Join-Path $app 'creative-studio-helper.mjs'
    $new = Join-Path $tmp 'helper.mjs'
    try { Invoke-WebRequest "$site/helper/creative-studio-helper.mjs" -OutFile $new -UseBasicParsing } catch { }
    if (-not ((Test-Path $new) -and (Select-String -Path $new -Pattern 'creative-studio-helper bundle' -SimpleMatch -Quiet))) {
      throw "ACS: Could not download the helper from $site. Check your internet connection and paste the command again."
    }
    Move-Item $new $helper -Force
    Say '[ok] Helper app'

    # ---- the launcher: what a double-click and the website's link start. Plain ASCII with no paths of
    # this PC in it, so cmd.exe reads it right whatever the user name is.
    $launcher = Join-Path $app 'Creative Studio Helper.bat'
    [IO.File]::WriteAllLines($launcher, [string[]]@(
      '@echo off',
      "rem Creative Studio helper, set up from $site. Double-click to start it; ""Sign in with ChatGPT""",
      'rem on the website starts it too. Leave the window open while you use Creative Studio.',
      'cd /d "%~dp0"',
      'set "NODE=node"',
      'if exist "%~dp0node\node.exe" set "NODE=%~dp0node\node.exe"',
      'if exist "%~dp0node\node.exe" set "PATH=%~dp0node;%PATH%"',
      'rem the newest helper from the website on each start; the copy already here when that fails',
      'if not defined ACS_NO_UPDATE (',
      "  curl.exe -fsSL --max-time 20 -o "".update.mjs"" ""$site/helper/creative-studio-helper.mjs"" >nul 2>nul && findstr /b /c:""// creative-studio-helper bundle"" "".update.mjs"" >nul 2>nul && move /y "".update.mjs"" ""creative-studio-helper.mjs"" >nul",
      '  if exist ".update.mjs" del /q ".update.mjs"',
      ')',
      '"%NODE%" "%~dp0creative-studio-helper.mjs" connect %*',
      'echo.',
      'echo   The helper has stopped.',
      'pause'
    ))
    Say "[ok] Set up in $app"
    Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
    $tmp = $null

    Write-Host ''
    Write-Host '  Starting the helper. Leave this window open while you use Creative Studio.'
    $env:ACS_NO_UPDATE = '1'
    try { & $node $helper connect $line --from-website } finally { Remove-Item Env:ACS_NO_UPDATE -ErrorAction SilentlyContinue }
  } catch {
    $message = "$($_.Exception.Message)"
    Write-Host ''
    if ($message.StartsWith('ACS: ')) { Write-Host ('  ' + $message.Substring(5)) -ForegroundColor Yellow }
    else { Write-Host "  The setup stopped: $message" -ForegroundColor Yellow }
    Write-Host ''
  } finally {
    if ($tmp) { Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue }
    Remove-Item Env:ACS_CONNECT -ErrorAction SilentlyContinue
  }
}
