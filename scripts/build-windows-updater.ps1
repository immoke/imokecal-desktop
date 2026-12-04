param([Parameter(Mandatory = $true)][string]$OutputDirectory)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$directory = (Resolve-Path -LiteralPath $OutputDirectory).ProviderPath
$compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
$key = Join-Path $root 'src/main/update-public-key.json'
$output = Join-Path $directory 'imokecal-update.exe'
$icon = Join-Path $root 'resources/icon.ico'
$source = Join-Path $root 'updater/Program.cs'
$options = @(
  '/nologo', '/target:winexe', '/platform:x64', '/langversion:5', '/optimize+',
  '/reference:System.Drawing.dll', '/reference:System.Windows.Forms.dll', '/reference:System.Web.Extensions.dll',
  "/win32icon:$icon", "/resource:$key,UpdatePublicKey", "/out:$output", $source
)
& $compiler @options
if ($LASTEXITCODE -ne 0) { throw 'The Windows updater could not be compiled.' }
