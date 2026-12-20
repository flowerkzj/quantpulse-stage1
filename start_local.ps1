[CmdletBinding()]
param(
    [ValidateRange(1024,65535)]
    [int]$Port = 8080,
    [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'
$venv = Join-Path $PSScriptRoot '.venv'
$python = Join-Path $venv 'Scripts\python.exe'
if (-not (Test-Path -LiteralPath $python)) {
    if (Get-Command py.exe -ErrorAction SilentlyContinue) {
        & py.exe -3 -m venv $venv
    } else {
        $launcher = Get-Command python.exe -All -ErrorAction SilentlyContinue |
            Where-Object { $_.Source -notlike '*\Microsoft\WindowsApps\*' } |
            Select-Object -First 1
        if ($launcher) {
            & $launcher.Source -m venv $venv
        } elseif (Test-Path -LiteralPath 'D:\app\Python\python.exe') {
            & 'D:\app\Python\python.exe' -m venv $venv
        } else {
            throw 'Install Python 3.10 or later with pip and venv first.'
        }
    }
    if ($LASTEXITCODE -ne 0) { throw 'Failed to create the virtual environment.' }
}
& $python -c "from importlib.util import find_spec; import sys; sys.exit(0 if find_spec('pypdf') and find_spec('pypdfium2') else 1)"
if ($LASTEXITCODE -ne 0) {
    & $python -m pip install 'pypdf>=6.6,<7' 'pypdfium2>=5.13,<6'
    if ($LASTEXITCODE -ne 0) { throw 'Could not install PDF dependencies.' }
}
Write-Host "QuantPulse Stage 4: http://127.0.0.1:$Port/ (Ctrl+C to stop)"
& $python (Join-Path $PSScriptRoot 'backend\stdlib_server.py') --host 127.0.0.1 --port $Port
