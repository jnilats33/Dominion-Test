[CmdletBinding(DefaultParameterSetName = 'Build')]
param(
    [Parameter(Mandatory, ParameterSetName = 'Assets')]
    [switch]$PrepareAssetsOnly,
    [Parameter(Mandatory, ParameterSetName = 'Check')]
    [switch]$CheckOnly
)

$ErrorActionPreference = "Stop"
$mobile = $PSScriptRoot
$repo = Split-Path $mobile -Parent
$android = Join-Path $mobile 'android'

function Assert-NoReparsePoints($item) {
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw "Refusing to clean generated assets through a link: $($item.FullName)"
    }
    if ($item.PSIsContainer) {
        foreach ($child in (Get-ChildItem -LiteralPath $item.FullName -Force)) {
            Assert-NoReparsePoints $child
        }
    }
}

function Initialize-WebAssets {
    $rootScripts = @('rule-tree.js', 'role-identity.js', 'firebase-messaging-sw.js')
    $nativeScripts = @('file-policy.js', 'private-files.js', 'profile-images.js', 'profile-image-store.js',
        'discretion.js', 'discretion-pin.js', 'discretion-controller.js', 'native-version.js', 'native-push.js')
    $scripts = @{}
    foreach ($file in $rootScripts) { $scripts[$file] = Join-Path $repo $file }
    foreach ($file in $nativeScripts) { $scripts[$file] = Join-Path $mobile $file }
    foreach ($file in $scripts.Keys) {
        if (!(Test-Path -LiteralPath $scripts[$file] -PathType Leaf)) { throw "Required web asset missing: $file" }
    }

    $html = [IO.File]::ReadAllText((Join-Path $repo 'index.html'))
    $gradle = [IO.File]::ReadAllText((Join-Path $android 'app/build.gradle'))
    $versions = [regex]::Matches($gradle, '(?m)^\s*versionName\s+"([0-9]+\.[0-9]+(?:\.[0-9]+)?)"\s*$')
    if ($versions.Count -ne 1) { throw "Expected exactly one Android versionName." }
    $version = $versions[0].Groups[1].Value
    $pattern = "const APP_VERSION = '[0-9.]+';"
    if ([regex]::Matches($html, $pattern).Count -ne 1) { throw "Expected exactly one APP_VERSION constant." }
    $html = [regex]::Replace($html, $pattern, "const APP_VERSION = '$version';")
    $titlePattern = '<title>Dominion TEST [^<]*</title>'
    if ([regex]::Matches($html, $titlePattern).Count -ne 1) { throw "Expected exactly one Dominion TEST title." }
    $html = [regex]::Replace($html, $titlePattern, "<title>Dominion TEST - v$version</title>")
    Write-Host "Android UI version: $version"
    if ([regex]::Matches($html, '</body>').Count -ne 1) { throw "Expected exactly one closing body tag." }
    foreach ($hook in @('function activateRoleSession() {')) {
        if ([regex]::Matches($html, [regex]::Escape($hook)).Count -ne 1) { throw "Missing native push session hook: $hook" }
        $html = $html.Replace($hook, $hook + ' window.DominionNativePush?.invalidate();')
    }
    foreach ($hook in @('function registerTestPushToken() {', 'async function requestPushPermissions() {')) {
        if ([regex]::Matches($html, [regex]::Escape($hook)).Count -ne 1) { throw "Missing or ambiguous native push hook: $hook" }
    }
    $html = $html.Replace('function registerTestPushToken() {', 'function registerTestPushToken() { if (window.DominionNativePush) return window.DominionNativePush.register(false);')
    $html = $html.Replace('async function requestPushPermissions() {', 'async function requestPushPermissions() { if (window.DominionNativePush) return window.DominionNativePush.register(true);')
    $nativeHooks = @(
        @('async function prepareRoleCallable(app) {', 'async function prepareRoleCallable(app) { if (window.DominionNativePush) return window.DominionNativePush.prepareCallable(app);'),
        @(('await app.auth().signOut();' + [char]10 + '        verifiedSessions.delete(app);'), ('if (window.DominionNativePush) await window.DominionNativePush.invalidate();' + [char]10 + '        await app.auth().signOut();' + [char]10 + '        verifiedSessions.delete(app);')),
        @("firebaseRoomPathPending!==DEFAULT_ROOM_CODE||location.hostname!=='jnilats33.github.io'||!location.pathname.startsWith('/Dominion-Test/'))return;", "firebaseRoomPathPending!==DEFAULT_ROOM_CODE||(!window.DominionNativePush&&(location.hostname!=='jnilats33.github.io'||!location.pathname.startsWith('/Dominion-Test/'))))return;")
    )
    $html = $html.Replace("`r`n", "`n")
    foreach ($pair in $nativeHooks) {
        if ([regex]::Matches($html, [regex]::Escape($pair[0])).Count -ne 1) { throw "Missing or ambiguous native hook: $($pair[0])" }
        $html = $html.Replace($pair[0], $pair[1])
    }
    $tags = ($nativeScripts | ForEach-Object { '<script src="' + $_ + '"></script>' }) -join ''
    $html = $html.Replace('</body>', $tags + '</body>')
    $www = Join-Path $mobile 'www'
    $config = Get-Content -LiteralPath (Join-Path $mobile 'capacitor.config.json') -Raw | ConvertFrom-Json
    if ($config.webDir -cne 'www' -or ($config.android.path -and $config.android.path -cne 'android')) {
        throw 'Expected Capacitor assets and Android project inside mobile/www and mobile/android.'
    }
    if ((Get-Item -LiteralPath $mobile -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw 'Refusing to prepare assets through a linked mobile directory.'
    }
    # Check the resolved target and all children before recursive deletion on Windows.
    $existing = Get-Item -LiteralPath $www -Force -ErrorAction SilentlyContinue
    if ($existing) {
        if (!$existing.PSIsContainer -or $existing.FullName -cne [IO.Path]::GetFullPath($www)) {
            throw 'Unexpected generated asset directory. No files were removed.'
        }
        Assert-NoReparsePoints $existing
        Remove-Item -LiteralPath $existing.FullName -Recurse -Force
    }
    New-Item -ItemType Directory -Path $www | Out-Null
    foreach ($file in $scripts.Keys) { Copy-Item -LiteralPath $scripts[$file] -Destination (Join-Path $www $file) }
    [IO.File]::WriteAllText((Join-Path $www 'index.html'), $html, [Text.UTF8Encoding]::new($false))
}

if ($PrepareAssetsOnly) {
    Initialize-WebAssets
    return
}

$cap = Join-Path $mobile 'node_modules/.bin/cap.cmd'
if (!(Test-Path -LiteralPath $cap -PathType Leaf)) {
    throw 'Local Capacitor CLI missing. Run npm ci in mobile before building.'
}
if (!(Get-Command node -CommandType Application -ErrorAction SilentlyContinue)) {
    throw 'Node.js 24 or newer is required by the local Capacitor CLI.'
}
$nodeVersion = & node --version
if ($LASTEXITCODE -ne 0 -or $nodeVersion -notmatch '^v(\d+)\.' -or [int]$Matches[1] -lt 24) {
    throw 'Node.js 24 or newer is required by the local Capacitor CLI.'
}
if (!(Test-Path -LiteralPath (Join-Path $android 'app/google-services.json') -PathType Leaf)) {
    throw 'Missing TEST Firebase configuration: mobile/android/app/google-services.json.'
}

$previousJava = $env:JAVA_HOME
$previousAndroid = $env:ANDROID_HOME
$previousSdk = $env:ANDROID_SDK_ROOT
Push-Location $mobile
try {
    if (!$env:JAVA_HOME) {
        $compiler = Get-Command javac.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if (!$compiler) { throw 'Set JAVA_HOME to an installed JDK 21 through 27.' }
        $env:JAVA_HOME = Split-Path (Split-Path $compiler.Source -Parent) -Parent
    }
    $javac = Join-Path $env:JAVA_HOME 'bin/javac.exe'
    if (!(Test-Path -LiteralPath $javac -PathType Leaf) -or
        !(Test-Path -LiteralPath (Join-Path $env:JAVA_HOME 'bin/java.exe') -PathType Leaf)) {
        throw 'JAVA_HOME must point to a JDK with both java.exe and javac.exe.'
    }
    $javaVersion = & $javac -version
    if ($LASTEXITCODE -ne 0 -or $javaVersion -notmatch '^javac (\d+)' -or [int]$Matches[1] -notin (21..27)) {
        throw 'This Android project requires JDK 21 through 27 with the Gradle 9.8.2 wrapper.'
    }

    $variables = Get-Content -LiteralPath (Join-Path $android 'variables.gradle') -Raw
    if ($variables -notmatch '(?m)^\s*compileSdkVersion\s*=\s*(\d+)\s*$') { throw 'Cannot read compileSdkVersion.' }
    $api = $Matches[1]
    $sdk = @($env:ANDROID_HOME, $env:ANDROID_SDK_ROOT, "$env:LOCALAPPDATA/Android/Sdk",
        "$env:USERPROFILE/AppData/Local/Android/Sdk") | Where-Object {
        $_ -and (Test-Path -LiteralPath (Join-Path $_ 'build-tools/36.0.0/aapt2.exe') -PathType Leaf) -and
        ((Test-Path -LiteralPath (Join-Path $_ "platforms/android-$api/android.jar") -PathType Leaf) -or
         (Test-Path -LiteralPath (Join-Path $_ "platforms/android-$api.0/android.jar") -PathType Leaf))
    } | Select-Object -First 1
    if (!$sdk) {
        throw "Set ANDROID_HOME or ANDROID_SDK_ROOT to an SDK with Android platform $api and Build Tools 36.0.0."
    }
    $env:ANDROID_HOME = (Resolve-Path -LiteralPath $sdk).Path
    $env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
    Write-Host "Toolchain: Node $nodeVersion, $javaVersion, Android SDK $api / Build Tools 36.0.0"

    Initialize-WebAssets
    # Capacitor replaces this generated directory during sync.
    foreach ($relative in @('.', 'app', 'app/src', 'app/src/main', 'app/src/main/assets')) {
        $parent = Get-Item -LiteralPath (Join-Path $android $relative) -Force -ErrorAction SilentlyContinue
        if ($parent -and (!$parent.PSIsContainer -or ($parent.Attributes -band [IO.FileAttributes]::ReparsePoint))) {
            throw 'Unexpected Android asset parent. Capacitor sync was skipped.'
        }
    }
    $public = Get-Item -LiteralPath (Join-Path $android 'app/src/main/assets/public') -Force -ErrorAction SilentlyContinue
    if ($public) {
        if (!$public.PSIsContainer) { throw 'Expected Android generated public assets to be a directory.' }
        Assert-NoReparsePoints $public
    }
    & $cap sync android
    if ($LASTEXITCODE -ne 0) { throw "Capacitor sync failed." }
    Set-Location -LiteralPath $android
    if ($CheckOnly) {
        & .\gradlew.bat --version
        if ($LASTEXITCODE -ne 0) { throw 'Gradle wrapper failed to start.' }
        & .\gradlew.bat --offline --no-daemon '-Pandroid.builder.sdkDownload=false' :app:processDebugMainManifest
        if ($LASTEXITCODE -ne 0) { throw 'Android configuration or debug manifest processing failed. See Gradle output.' }
        return
    }
    & .\gradlew.bat '-Pandroid.builder.sdkDownload=false' assembleDebug
    if ($LASTEXITCODE -ne 0) { throw "Android build failed." }
    Get-Item .\app\build\outputs\apk\debug\app-debug.apk | Select-Object Name, Length, LastWriteTime
} finally {
    Pop-Location
    $env:JAVA_HOME = $previousJava
    $env:ANDROID_HOME = $previousAndroid
    $env:ANDROID_SDK_ROOT = $previousSdk
}
