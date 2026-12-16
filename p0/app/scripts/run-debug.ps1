# Launch the Tauri debug build using the E-drive GNU toolchain runtime, JDK tools and E-drive WebView2 data.
$ErrorActionPreference = 'Stop'
$exe = Join-Path $PSScriptRoot '..\src-tauri\target\debug\arthas-studio.exe'
if (-not (Test-Path -LiteralPath $exe)) {
  throw 'arthas-studio.exe not found. Build first: npm run tauri -- build --debug --no-bundle'
}
$env:PATH = 'E:\MyDevelopTool\msys2\msys64\mingw64\bin;' + $env:PATH
if (-not $env:ARTHAS_STUDIO_JAVA_HOME) {
  $jdk = 'E:\MyDevelopTool\jdk\jdk21.0.12'
  if (Test-Path -LiteralPath (Join-Path $jdk 'bin\java.exe')) {
    $env:ARTHAS_STUDIO_JAVA_HOME = $jdk
    $env:JAVA_HOME = $jdk
    $env:PATH = (Join-Path $jdk 'bin') + ';' + $env:PATH
  }
}
if (-not $env:ARTHAS_STUDIO_BOOT_JAR) {
  $boot = Join-Path $PSScriptRoot '..\..\tools\arthas-boot.jar'
  if (Test-Path -LiteralPath $boot) {
    $env:ARTHAS_STUDIO_BOOT_JAR = (Resolve-Path -LiteralPath $boot).Path
  }
}
$env:WEBVIEW2_USER_DATA_FOLDER = 'E:\MyDevelopTool\cache\webview2\arthas-studio'
$env:LOCALAPPDATA = 'E:\MyDevelopTool\cache\LocalAppData'
New-Item -ItemType Directory -Force -Path $env:WEBVIEW2_USER_DATA_FOLDER, $env:LOCALAPPDATA | Out-Null
Start-Process -FilePath $exe
Write-Host 'Arthas Studio started (Tauri debug build). Choose a running Java process in the startup picker.'
