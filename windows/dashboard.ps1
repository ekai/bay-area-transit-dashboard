# Runs the dashboard in the background on Windows. See "Running persistently (Windows)" in the README.
# Plain ASCII, please: Windows PowerShell 5.1 misreads anything else.
param(
  [Parameter(Mandatory = $true, Position = 0)]
  [ValidateSet('install', 'start', 'stop', 'status', 'uninstall', 'run')]
  [string]$Action
)
$ErrorActionPreference = 'Stop'

$Name = 'Bay Area Transit Dashboard'
$Project = Split-Path -Parent $PSScriptRoot
$Shortcut = Join-Path ([Environment]::GetFolderPath('Startup')) "$Name.lnk"
$LogFolder = Join-Path $env:LOCALAPPDATA 'bay-area-transit-dashboard'
$Log = Join-Path $LogFolder 'out.log'
$MaxLogBytes = 10MB
$RestartSeconds = 15

$PowerShell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
# How the background copy is started, and so how it's recognized later.
$RunCommand = "-File `"$PSCommandPath`" run"

# The background copy, told apart from every other PowerShell by this script's full path.
function Get-Runner {
  Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" | Where-Object {
    $_.ProcessId -ne $PID -and $_.CommandLine -and
    $_.CommandLine.IndexOf($RunCommand, [StringComparison]::OrdinalIgnoreCase) -ge 0
  }
}

# conhost keeps Windows Terminal from opening a window for it.
$Conhost = Join-Path $env:SystemRoot 'System32\conhost.exe'
$ConhostArguments = "`"$PowerShell`" -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden $RunCommand"

function Start-Dashboard {
  if (Get-Runner) {
    Write-Output 'Already running.'
    return
  }
  if (-not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) {
    throw 'npm was not found. Install Node.js from https://nodejs.org/ and open a new window.'
  }
  if (-not (Test-Path (Join-Path $Project 'node_modules'))) {
    throw 'Run "npm install" in the project folder first.'
  }
  Start-Process -FilePath $Conhost -ArgumentList $ConhostArguments -WorkingDirectory $Project -WindowStyle Hidden
  Write-Output 'Started. Give it a few seconds, then open http://localhost:5173'
}

function Stop-Dashboard {
  $runners = @(Get-Runner)
  if ($runners.Count -eq 0) {
    Write-Output 'Not running.'
    return
  }
  foreach ($runner in $runners) {
    # /T takes npm, the server and Vite with it.
    & taskkill.exe /PID $runner.ProcessId /T /F | Out-Null
  }
  Write-Output 'Stopped.'
}

switch ($Action) {
  'install' {
    $link = (New-Object -ComObject WScript.Shell).CreateShortcut($Shortcut)
    $link.TargetPath = $Conhost
    $link.Arguments = $ConhostArguments
    $link.WorkingDirectory = $Project
    $link.WindowStyle = 7
    $link.Description = $Name
    $link.Save()
    Write-Output 'It will start whenever you sign in.'
    Start-Dashboard
  }
  'start' { Start-Dashboard }
  'stop' { Stop-Dashboard }
  'status' {
    if (Get-Runner) { Write-Output 'Running: http://localhost:5173' } else { Write-Output 'Not running.' }
    if (Test-Path $Shortcut) { Write-Output 'Starts when you sign in.' } else { Write-Output 'Does not start by itself.' }
    Write-Output "Log: $Log"
  }
  'uninstall' {
    Stop-Dashboard
    if (Test-Path $Shortcut) { Remove-Item $Shortcut }
    Write-Output 'It will no longer start when you sign in.'
  }
  'run' {
    Set-Location $Project
    New-Item -ItemType Directory -Force -Path $LogFolder | Out-Null
    while ($true) {
      if ((Test-Path $Log) -and (Get-Item $Log).Length -gt $MaxLogBytes) {
        Move-Item -Force $Log (Join-Path $LogFolder 'out.old.log')
      }
      # Not "dev", which waits for an edit when the server crashes instead of ending.
      # cmd does the redirecting: PowerShell 5.1 would write UTF-16 and dress up stderr as errors.
      & cmd.exe /d /c "npm.cmd run background >> `"$Log`" 2>&1"
      Start-Sleep -Seconds $RestartSeconds
    }
  }
}
