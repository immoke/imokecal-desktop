param(
  [string]$OutputDirectory = 'dist',
  [switch]$PrepareOnly,
  [switch]$Preview,
  [string]$UpdateBaseDirectory
)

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
& (Join-Path $PSScriptRoot 'build-windows-updater.ps1') -OutputDirectory (Join-Path $portable 'resources')
$electron = (Get-Content -Raw -LiteralPath (Join-Path $root 'node_modules/electron/package.json') | ConvertFrom-Json).version
if ($electron -notmatch '^\d+\.\d+\.\d+') { throw 'Cannot identify the packaged Electron runtime.' }
@{ electron = $electron; architecture = 'x64'; updaterProtocol = 1 } | ConvertTo-Json -Compress |
  Set-Content -LiteralPath (Join-Path $portable 'resources/imokecal-runtime.json') -Encoding ascii
foreach ($notice in @('LICENSE','THIRD-PARTY-NOTICES.md','licenses/MiSans-LICENSE.pdf')) {
  $sourceHash = (Get-FileHash -LiteralPath (Join-Path $root $notice)).Hash
  $archiveHash = (Get-FileHash -LiteralPath (Join-Path (Join-Path $portable 'resources') $notice)).Hash
  if ($sourceHash -ne $archiveHash) { throw "Missing or incorrect notice: $notice" }
}

$marker = Join-Path $portable 'portable.flag'
New-Item -Path $marker -ItemType File -Force | Out-Null
$previewMarker = Join-Path $portable 'portable-preview.flag'
if ($Preview) {
  New-Item -Path $previewMarker -ItemType File -Force | Out-Null
} elseif (Test-Path -LiteralPath $previewMarker) {
  throw 'Build a fresh Windows directory before packaging a non-preview release.'
}
if ($PrepareOnly) { return }

$updateFiles = @()
if ($UpdateBaseDirectory) {
  $base = (Resolve-Path -LiteralPath $UpdateBaseDirectory).ProviderPath
  if ($base -eq $portable -or !(Test-Path -LiteralPath (Join-Path $base 'portable.flag') -PathType Leaf)) {
    throw 'Select a previously released Windows portable directory as the manual update base.'
  }
  foreach ($runtime in @('resources.pak', 'ffmpeg.dll', 'v8_context_snapshot.bin')) {
    $before = Join-Path $base $runtime
    $after = Join-Path $portable $runtime
    if (!(Test-Path -LiteralPath $before -PathType Leaf) -or
        (Get-FileHash -LiteralPath $before).Hash -ne (Get-FileHash -LiteralPath $after).Hash) {
      throw 'The Electron runtime changed. Use the complete portable ZIP.'
    }
  }

  # The calendar reports the version in app.asar. Reuse the matching Windows EXE.
  $alwaysInclude = @('resources/app.asar', 'resources/imokecal-update.exe', 'resources/imokecal-runtime.json')
  $updateFiles = @(Get-ChildItem -LiteralPath $portable -File -Recurse | ForEach-Object {
    $relative = $_.FullName.Substring($portable.Length + 1).Replace('\', '/')
    if ($relative -notin @('imokecal-desktop.exe', 'portable-preview.flag', 'version', 'resources/default_app.asar')) {
      $previous = Join-Path $base $relative
      if ($relative -in $alwaysInclude -or !(Test-Path -LiteralPath $previous -PathType Leaf) -or
          (Get-FileHash -LiteralPath $_.FullName).Hash -ne (Get-FileHash -LiteralPath $previous).Hash) {
        $relative
      }
    }
  })
  if (@($updateFiles | Where-Object { $_ -match '(?i)(^|/)(?:session|backups|logs)(?:/|$)|\.sqlite(?:$|-)|\.dpapi$' }).Count) {
    throw 'The update ZIP must be created from a clean package, without profile data.'
  }
}

$suffix = if ($Preview) { '-online-update-test' } else { '' }
$name = "imokecal-desktop-$version-windows-x64-portable$suffix.zip"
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

if ($updateFiles.Count) {
  $manual = Join-Path $output "imokecal-desktop-$version-windows-x64-manual-update.zip"
  $staged = Join-Path $output ('.manual-update-' + [Guid]::NewGuid().ToString('N') + '.zip')
  try {
    $zip = [IO.Compression.ZipFile]::Open($staged, [IO.Compression.ZipArchiveMode]::Create)
    try {
      foreach ($relative in $updateFiles) {
        [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
          $zip, (Join-Path $portable $relative), $relative, [IO.Compression.CompressionLevel]::Optimal
        )
      }
    } finally { $zip.Dispose() }
    Move-Item -LiteralPath $staged -Destination $manual -Force
  } finally {
    if (Test-Path -LiteralPath $staged) { Remove-Item -LiteralPath $staged -Force }
  }
  Write-Output $manual
}
