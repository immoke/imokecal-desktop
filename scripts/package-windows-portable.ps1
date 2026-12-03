param([string]$OutputDirectory = 'dist')

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$package = Get-Content -Raw -LiteralPath (Join-Path $root 'package.json') | ConvertFrom-Json
$version = $package.shortVersion
if ($version -notmatch '^(?:\d+\.){3}\d+$') { throw 'A four-part public version is required' }

$output = (Resolve-Path -LiteralPath $OutputDirectory).ProviderPath
$portable = Join-Path $output 'win-unpacked'
$executable = Join-Path $portable 'imokecal-desktop.exe'
if (!(Test-Path -LiteralPath $executable -PathType Leaf)) { throw 'Build the Windows x64 directory first' }
$metadata = (Get-Item -LiteralPath $executable).VersionInfo
if ($metadata.ProductName -ne $package.productName -or $metadata.FileDescription -ne $package.productName) {
  throw 'The Windows executable is missing the packaged application name'
}
if (Get-ChildItem -LiteralPath $portable -File -Filter '*.sqlite') { throw 'The package must use a fresh build directory' }
foreach ($notice in @('LICENSE','THIRD-PARTY-NOTICES.md','licenses/MiSans-LICENSE.pdf')) {
  $sourceHash = (Get-FileHash -LiteralPath (Join-Path $root $notice)).Hash
  $archiveHash = (Get-FileHash -LiteralPath (Join-Path (Join-Path $portable 'resources') $notice)).Hash
  if ($sourceHash -ne $archiveHash) { throw "Missing or incorrect notice: $notice" }
}

$marker = Join-Path $portable 'portable.flag'
New-Item -Path $marker -ItemType File -Force | Out-Null
$name = "imokecal-desktop-$version-windows-x64-portable.zip"
$archive = Join-Path $output $name
$staged = Join-Path $output ('.portable-' + [Guid]::NewGuid().ToString('N') + '.zip')
Add-Type -AssemblyName System.IO.Compression.FileSystem
try {
  [IO.Compression.ZipFile]::CreateFromDirectory($portable, $staged, [IO.Compression.CompressionLevel]::Optimal, $false)
  Move-Item -LiteralPath $staged -Destination $archive -Force
} finally {
  if (Test-Path -LiteralPath $staged) { Remove-Item -LiteralPath $staged -Force }
}
Write-Output $archive
