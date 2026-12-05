$ErrorActionPreference = "Stop"

$mobile = $PSScriptRoot
$repo = Split-Path $mobile -Parent

$env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"

Push-Location $mobile

try {
    New-Item -ItemType Directory -Force www | Out-Null

    foreach ($file in @(
        "index.html",
        "rule-tree.js",
        "firebase-messaging-sw.js"
    )) {
        Copy-Item (Join-Path $repo $file) ".\www\$file" -Force
    }

    & npx.cmd cap sync android
    if ($LASTEXITCODE -ne 0) {
        throw "Capacitor sync failed."
    }

    Set-Location "$mobile\android"

    & .\gradlew.bat assembleDebug
    if ($LASTEXITCODE -ne 0) {
        throw "Android build failed."
    }

    Get-Item .\app\build\outputs\apk\debug\app-debug.apk |
        Select-Object Name, Length, LastWriteTime
}
finally {
    Pop-Location
}
