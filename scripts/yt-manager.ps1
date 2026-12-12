param(
    [ValidateSet('Start', 'Stop', 'Restart', 'Build')]
    [string]$Action = 'Start',
    [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$logs = Join-Path $root 'logs'
$statePath = Join-Path $logs 'processes.json'
$frontend = Join-Path $root 'frontend'
$backend = Join-Path $root 'backend'
$electron = Join-Path $root 'electron'
$logPath = Join-Path $logs $(if ($Action -eq 'Build') { 'build.log' } else { 'startup.log' })
New-Item -ItemType Directory -Path $logs -Force | Out-Null

function Write-Status([string]$Message) {
    $line = "$(Get-Date -Format 'HH:mm:ss') $Message"
    Write-Host $line
    Add-Content -LiteralPath $logPath -Value $line
}

function Invoke-Step([string]$Directory, [string]$Executable, [string[]]$Arguments) {
    Push-Location -LiteralPath $Directory
    try {
        $ErrorActionPreference = 'Continue'
        & $Executable @Arguments 2>&1 | ForEach-Object {
            $line = [string]$_
            # Keep credentials out of logs, including package mirror credentials.
            $line = $line -replace '(?i)(https?://)[^\s/]+@', '$1[redacted]@'
            $line = $line -replace '(?i)([?&](?:key|token|signature|password)=[^&\s]*)', '[redacted]'
            Write-Host $line
            Add-Content -LiteralPath $logPath -Value $line
        }
        if ($LASTEXITCODE -ne 0) { throw "$([IO.Path]::GetFileName($Executable)) exited with code $LASTEXITCODE." }
    } finally {
        Pop-Location
    }
}

function Test-Python([string]$Executable, [string[]]$Prefix = @()) {
    if (!$Executable) { return $false }
    $ErrorActionPreference = 'Continue'
    & $Executable @Prefix -c 'import sys; sys.exit(not ((3, 11) <= sys.version_info[:2] <= (3, 14)))' 2>$null
    return $LASTEXITCODE -eq 0
}

function Test-Imports([string]$Python, [string]$Imports) {
    $ErrorActionPreference = 'Continue'
    & $Python -c $Imports 2>$null
    return $LASTEXITCODE -eq 0
}

function Install-Runtime([string]$Package, [string]$DownloadPage) {
    $winget = Get-Command winget.exe -ErrorAction SilentlyContinue
    if (!$winget) {
        throw "WinGet is unavailable. Install the runtime from $DownloadPage and run this launcher again."
    }
    Write-Status "Installing $Package with Windows Package Manager."
    Invoke-Step $root $winget.Source @('install', '--id', $Package, '--exact', '--source', 'winget',
        '--silent', '--accept-source-agreements', '--accept-package-agreements')

    # Installers update the persistent PATH. This launcher is already running.
    $env:Path = @(
        $env:Path
        [Environment]::GetEnvironmentVariable('Path', 'Machine')
        [Environment]::GetEnvironmentVariable('Path', 'User')
    ) -join ';'
}

function Find-Python {
    $launcher = Get-Command py.exe -ErrorAction SilentlyContinue
    if ($launcher) {
        foreach ($candidate in '-3.14', '-3.13', '-3.12', '-3.11') {
            if (Test-Python $launcher.Source @($candidate)) {
                return @{ Executable = $launcher.Source; Arguments = @($candidate) }
            }
        }
    }

    $candidates = @((Get-Command python.exe -All -ErrorAction SilentlyContinue).Source)
    foreach ($base in $env:LOCALAPPDATA, $env:ProgramFiles) {
        if (!$base) { continue }
        $candidates += Join-Path $base 'Programs\Python\Python312\python.exe'
        $candidates += Join-Path $base 'Python312\python.exe'
    }
    foreach ($candidate in $candidates | Select-Object -Unique) {
        if ($candidate -and $candidate -notlike '*\Microsoft\WindowsApps\python.exe' -and
            (Test-Path -LiteralPath $candidate -PathType Leaf) -and (Test-Python $candidate)) {
            return @{ Executable = $candidate; Arguments = @() }
        }
    }
}

function Initialize-Python {
    $venv = Join-Path $backend '.venv'
    $python = Join-Path $venv 'Scripts\python.exe'
    if (!(Test-Path -LiteralPath $python -PathType Leaf) -or !(Test-Python $python)) {
        $runtime = Find-Python
        if (!$runtime) {
            Install-Runtime 'Python.Python.3.12' 'https://www.python.org/downloads/windows/'
            $runtime = Find-Python
        }
        if (!$runtime) { throw 'Python 3.11 through 3.14 could not be located after installation.' }
        if (Test-Path -LiteralPath $venv) {
            $savedName = '.venv.unusable-' + [guid]::NewGuid().ToString('N')
            Rename-Item -LiteralPath $venv -NewName $savedName
            Write-Status "Preserved the unusable virtual environment as backend\$savedName."
        }
        Write-Status 'Creating the backend virtual environment.'
        Invoke-Step $backend $runtime.Executable ($runtime.Arguments + @('-m', 'venv', $venv))
    }
    $requirements = Join-Path $backend 'requirements.txt'
    $marker = Join-Path $venv 'ytm-requirements.sha256'
    $hash = (Get-FileHash -LiteralPath $requirements).Hash
    $previous = if (Test-Path -LiteralPath $marker) { Get-Content -Raw -LiteralPath $marker }
    $installed = Test-Imports $python 'import fastapi, uvicorn, sqlalchemy, httpx, python_multipart, pydantic'
    if (!$installed -or $previous -ne $hash) {
        Write-Status 'Installing backend dependencies.'
        Invoke-Step $backend $python @('-m', 'pip', 'install', '-r', $requirements)
        Invoke-Step $backend $python @('-m', 'pip', 'check')
        Set-Content -LiteralPath $marker -NoNewline -Value $hash
    }
    return $python
}

function Find-Node {
    $candidates = @((Get-Command node.exe -All -ErrorAction SilentlyContinue).Source)
    foreach ($base in $env:ProgramFiles, $env:ProgramW6432) {
        if ($base) { $candidates += Join-Path $base 'nodejs\node.exe' }
    }
    foreach ($node in $candidates | Select-Object -Unique) {
        if (!$node -or !(Test-Path -LiteralPath $node -PathType Leaf)) { continue }
        $npm = Join-Path (Split-Path $node -Parent) 'npm.cmd'
        if (!(Test-Path -LiteralPath $npm -PathType Leaf)) { continue }
        $version = $null
        $reported = & $node --version
        if ($LASTEXITCODE -eq 0 -and [version]::TryParse(([string]$reported).TrimStart('v'), [ref]$version) -and
            $version -ge [version]'22.12') {
            return @{ Node = $node; Npm = $npm }
        }
    }
}

function Initialize-Node {
    $runtime = Find-Node
    if (!$runtime) {
        Install-Runtime 'OpenJS.NodeJS.LTS' 'https://nodejs.org/en/download'
        $runtime = Find-Node
    }
    if (!$runtime) { throw 'Node.js 22.12 or newer with npm could not be located after installation.' }
    $env:Path = (Split-Path $runtime.Node -Parent) + ';' + $env:Path
    return $runtime
}

function Initialize-Frontend($Toolchain) {
    $lock = Join-Path $frontend 'package-lock.json'
    $marker = Join-Path $frontend 'node_modules\.ytm-lock.sha256'
    $hash = (Get-FileHash -LiteralPath $lock).Hash
    $previous = if (Test-Path -LiteralPath $marker) { Get-Content -Raw -LiteralPath $marker }
    Push-Location -LiteralPath $frontend
    try {
        $ErrorActionPreference = 'Continue'
        & $Toolchain.Node -e "Promise.all(['vite', '@vitejs/plugin-react', 'react', 'react-dom'].map(name => import(name))).catch(() => process.exit(1))" 2>$null | Out-Null
        $installed = $LASTEXITCODE -eq 0
        $ErrorActionPreference = 'Stop'
    } finally {
        Pop-Location
    }
    if (!$installed -or $previous -ne $hash) {
        $modules = Join-Path $frontend 'node_modules'
        if (!$previous -and (Test-Path -LiteralPath $modules)) {
            $resolved = (Resolve-Path -LiteralPath $modules).Path
            if ($resolved -ne $modules) { throw 'Unexpected frontend dependency path.' }
            $savedName = 'node_modules.unusable-' + [guid]::NewGuid().ToString('N')
            Rename-Item -LiteralPath $resolved -NewName $savedName
            Write-Status "Preserved dependencies from the previous install as frontend\$savedName."
        }
        Write-Status 'Installing frontend dependencies from package-lock.json.'
        Invoke-Step $frontend $Toolchain.Npm @('ci', '--no-audit', '--no-fund')
        Set-Content -LiteralPath $marker -NoNewline -Value $hash
    }
}

function Read-State {
    if (Test-Path -LiteralPath $statePath) {
        return Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json
    }
}

function Save-State($State) {
    $temporary = "$statePath.tmp"
    $State | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $temporary -Encoding UTF8
    if (Test-Path -LiteralPath $statePath) {
        $backup = "$statePath.previous"
        [IO.File]::Replace($temporary, $statePath, $backup)
        Remove-Item -LiteralPath $backup
    } else {
        [IO.File]::Move($temporary, $statePath)
    }
}

function Get-OwnedProcess($Record) {
    if (!$Record) { return }
    $process = Get-Process -Id $Record.ProcessId -ErrorAction SilentlyContinue
    if ($process -and [string]$process.StartTime.ToUniversalTime().Ticks -eq $Record.StartTicks -and
        $process.Path -eq $Record.Executable) { return $process }
}

function Test-Health([string]$Base, [string]$Instance) {
    try {
        $response = Invoke-RestMethod -Uri "$Base/api/health" -TimeoutSec 2 -ErrorAction Stop
        return $response.status -eq 'ok' -and $response.app -eq 'yt-manager' -and $response.instance -eq $Instance
    } catch { return $false }
}

function Find-Port([int]$Preferred) {
    $listeners = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
    if ($Preferred -and $Preferred -notin $listeners.Port) { return $Preferred }
    $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
    try {
        $listener.Start()
        $port = $listener.LocalEndpoint.Port
    } finally {
        $listener.Stop()
    }
    if ($Preferred) { Write-Status "Port $Preferred is occupied by a listener outside this launch. Using $port." }
    return $port
}

function Start-Server([string]$Name, [string]$Directory, [string]$Executable, [string]$Arguments) {
    $stderr = Join-Path $logs "$Name.log"
    $stdout = Join-Path $logs "$Name-output.log"
    $options = @{
        FilePath = $Executable
        ArgumentList = $Arguments
        WorkingDirectory = $Directory
        WindowStyle = 'Hidden'
        PassThru = $true
        RedirectStandardError = $stderr
        RedirectStandardOutput = $stdout
    }
    $process = Start-Process @options
    try {
        return [pscustomobject]@{
            ProcessId = $process.Id
            StartTicks = [string]$process.StartTime.ToUniversalTime().Ticks
            Executable = $Executable
        }
    } catch {
        throw "$Name exited immediately. See $stderr and $stdout."
    }
}

function Wait-Health($Record, [string]$Base, [string]$Instance, [string]$Name) {
    $deadline = (Get-Date).AddSeconds(45)
    do {
        if (!(Get-OwnedProcess $Record)) { break }
        if (Test-Health $Base $Instance) { return }
        Start-Sleep -Milliseconds 350
    } while ((Get-Date) -lt $deadline)
    foreach ($file in "$Name.log", "$Name-output.log") {
        $path = Join-Path $logs $file
        if (Test-Path -LiteralPath $path) { Get-Content -LiteralPath $path -Tail 20 | Write-Host }
    }
    throw "$Name did not pass its health check at $Base/api/health. See logs\$Name.log and logs\$Name-output.log."
}

function Stop-OwnedProcess($Record) {
    $process = Get-OwnedProcess $Record
    if ($process) {
        & taskkill.exe /PID $process.Id /T /F | Out-Host
        if ($LASTEXITCODE -ne 0 -and (Get-OwnedProcess $Record)) {
            throw "Could not stop owned process $($process.Id)."
        }
    }
}

function Stop-Application($State) {
    if (!$State) { return }
    Stop-OwnedProcess $State.Frontend
    $process = Get-OwnedProcess $State.Backend
    $stopFile = Join-Path $logs "stop-$($State.Instance)"
    if ($process) {
        New-Item -ItemType File -Path $stopFile -Force | Out-Null
        if (!$process.WaitForExit(12000)) { Stop-OwnedProcess $State.Backend }
    }
    if (Test-Path -LiteralPath $stopFile) { Remove-Item -LiteralPath $stopFile }
    Remove-Item -LiteralPath $statePath -ErrorAction SilentlyContinue
}

function Show-Application([string]$Url) {
    Write-Status "Open $Url"
    if (!$NoBrowser) {
        try { Start-Process -FilePath $Url } catch { Write-Status 'Could not open the default browser. Open the URL above.' }
    }
}

function Start-Application {
    $state = Read-State
    if ($state -and (Get-OwnedProcess $state.Backend) -and (Get-OwnedProcess $state.Frontend) -and
        (Test-Health $state.BackendUrl $state.Instance) -and (Test-Health $state.FrontendUrl $state.Instance)) {
        Write-Status 'YT Manager is already running for this workspace.'
        Show-Application $state.FrontendUrl
        return
    }
    Stop-Application $state

    $tools = Initialize-Node
    $python = Initialize-Python
    Initialize-Frontend $tools
    $backendPort = Find-Port 8000
    $frontendPort = Find-Port 5173
    while ($frontendPort -eq $backendPort) { $frontendPort = Find-Port 5173 }

    $state = [pscustomobject]@{
        Instance = [guid]::NewGuid().ToString('N')
        BackendUrl = "http://127.0.0.1:$backendPort"
        FrontendUrl = "http://localhost:$frontendPort"
        Backend = $null
        Frontend = $null
    }
    $env:YTM_INSTANCE = $state.Instance
    $env:YTM_PORT = "$backendPort"
    $env:YTM_STOP_FILE = Join-Path $logs "stop-$($state.Instance)"
    $env:YTM_DEV_BACKEND = $state.BackendUrl
    $env:YTM_ENV = 'development'
    $workspaceData = Join-Path $root '.data'
    if (!$env:YTM_DATA_DIR -and (Test-Path -LiteralPath (Join-Path $workspaceData 'ytmanager.db'))) {
        $env:YTM_DATA_DIR = $workspaceData
    }
    try {
        Write-Status "Starting FastAPI on $($state.BackendUrl)."
        $state.Backend = Start-Server 'backend' $backend $python '-u run.py'
        Save-State $state
        Wait-Health $state.Backend $state.BackendUrl $state.Instance 'backend'
        Write-Status 'FastAPI is healthy. Starting Vite.'
        $state.Frontend = Start-Server 'frontend' $frontend $tools.Node "node_modules/vite/bin/vite.js --host localhost --port $frontendPort --strictPort"
        Save-State $state
        Wait-Health $state.Frontend $state.FrontendUrl $state.Instance 'frontend'
    } catch {
        Stop-Application $state
        throw
    }
    Show-Application $state.FrontendUrl
}

function Build-Application {
    $tools = Initialize-Node
    $python = Initialize-Python
    Initialize-Frontend $tools
    Write-Status 'Building the production frontend.'
    Invoke-Step $frontend $tools.Npm @('run', 'build')
    Write-Status 'Packaging the Python backend.'
    if (!(Test-Imports $python 'import PyInstaller')) {
        Invoke-Step $backend $python @('-m', 'pip', 'install', '-r', 'requirements-build.txt')
    }
    Invoke-Step $backend $python @('-m', 'PyInstaller', '--noconfirm', '--onefile', '--name', 'ytm-backend',
        '--collect-submodules', 'uvicorn', '--hidden-import', 'app.main', 'run.py')
    $env:YTM_PORT = [string](Find-Port 0)
    $env:YTM_DATA_DIR = Join-Path $logs ('packaged-smoke-' + [guid]::NewGuid().ToString('N'))
    $env:YTM_STATIC_DIR = Join-Path $frontend 'dist'
    $env:YTM_INSTANCE = [guid]::NewGuid().ToString('N')
    $env:YTM_STOP_FILE = Join-Path $logs "stop-$($env:YTM_INSTANCE)"
    Write-Status 'Checking the packaged backend on loopback with an isolated database.'
    $record = Start-Server 'packaged-backend' $backend (Join-Path $backend 'dist\ytm-backend.exe') '--smoke'
    try {
        Wait-Health $record "http://127.0.0.1:$env:YTM_PORT" $env:YTM_INSTANCE 'packaged-backend'
        $page = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$env:YTM_PORT/" -TimeoutSec 5
        if ($page.StatusCode -ne 200) { throw 'The packaged backend did not serve the frontend.' }
    } finally {
        $process = Get-OwnedProcess $record
        if ($process) {
            New-Item -ItemType File -Path $env:YTM_STOP_FILE -Force | Out-Null
            if (!$process.WaitForExit(12000)) { Stop-OwnedProcess $record }
            Remove-Item -LiteralPath $env:YTM_STOP_FILE
        }
    }
    Write-Status 'Installing Electron packaging dependencies.'
    $install = if (Test-Path -LiteralPath (Join-Path $electron 'package-lock.json')) { 'ci' } else { 'install' }
    Invoke-Step $electron $tools.Npm @($install, '--no-audit', '--no-fund')
    Write-Status 'Building the Windows x64 installer.'
    Invoke-Step $electron $tools.Npm @('run', 'dist', '--', '--x64')
    Write-Status "Installer directory $electron\dist"
}

$hasher = [Security.Cryptography.SHA256]::Create()
try {
    $key = [BitConverter]::ToString($hasher.ComputeHash([Text.Encoding]::UTF8.GetBytes($root.ToLowerInvariant()))).Replace('-', '')
} finally {
    $hasher.Dispose()
}
$mutex = New-Object Threading.Mutex($false, "Local\YTManager-$key")
$locked = $false
try {
    try { $locked = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $locked = $true }
    if (!$locked) { throw 'Another launcher operation is in progress for this workspace.' }
    switch ($Action) {
        'Start' { Start-Application }
        'Stop' { Stop-Application (Read-State); Write-Status 'YT Manager stopped.' }
        'Restart' { Stop-Application (Read-State); Start-Application }
        'Build' { Build-Application }
    }
} catch {
    Write-Status "ERROR $($_.Exception.Message)"
    exit 1
} finally {
    if ($locked) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}

