$ErrorActionPreference = "Stop"
$mobile = $PSScriptRoot
$repo = Split-Path $mobile -Parent
$env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
Push-Location $mobile
try {
    New-Item -ItemType Directory -Force www | Out-Null
    foreach ($file in @("index.html","rule-tree.js","firebase-messaging-sw.js")) {
        Copy-Item (Join-Path $repo $file) ".\www\$file" -Force
    }
    Copy-Item (Join-Path $mobile "native-version.js") ".\www\native-version.js" -Force
    Copy-Item (Join-Path $mobile "native-push.js") ".\www\native-push.js" -Force
    $index = Join-Path $mobile "www\index.html"
    $html = [System.IO.File]::ReadAllText($index)
    $gradle = [System.IO.File]::ReadAllText((Join-Path $mobile "android\app\build.gradle"))
    $versions = [regex]::Matches($gradle, '(?m)^\s*versionName\s+"([0-9]+\.[0-9]+(?:\.[0-9]+)?)"\s*$')
    if ($versions.Count -ne 1) { throw "Expected exactly one Android versionName." }
    $version = $versions[0].Groups[1].Value
    $pattern = "const APP_VERSION = '[0-9.]+';"
    if ([regex]::Matches($html, $pattern).Count -ne 1) { throw "Expected exactly one APP_VERSION constant." }
    $html = [regex]::Replace($html, $pattern, "const APP_VERSION = '$version';")
    $html = [regex]::Replace($html, '<title>Dominion TEST [^<]*</title>', "<title>Dominion TEST - v$version</title>")
    Write-Host "Android UI version: $version"
    if ([regex]::Matches($html, '</body>').Count -ne 1) { throw "Expected exactly one closing body tag." }
    foreach ($hook in @('function activateRoleSession() {')) {
        if ([regex]::Matches($html, [regex]::Escape($hook)).Count -ne 1) { throw "Missing native push session hook: $hook" }
        $html = $html.Replace($hook, $hook + ' window.DominionNativePush?.invalidate();')
    }
    $html = $html.Replace('function registerTestPushToken() {', 'function registerTestPushToken() { if (window.DominionNativePush) return window.DominionNativePush.register(false);')
    $html = $html.Replace('async function requestPushPermissions() {', 'async function requestPushPermissions() { if (window.DominionNativePush) return window.DominionNativePush.register(true);')
    $nativeHooks = @(
        @('async function prepareRoleCallable(app) {', 'async function prepareRoleCallable(app) { if (window.DominionNativePush) return window.DominionNativePush.prepareCallable(app);'),
        @('await app.auth().signOut();' + [char]10 + '        verifiedSessions.delete(app);', 'if (window.DominionNativePush) await window.DominionNativePush.invalidate();' + [char]10 + '        await app.auth().signOut();' + [char]10 + '        verifiedSessions.delete(app);'),
        @("firebaseRoomPathPending!==DEFAULT_ROOM_CODE||location.hostname!=='jnilats33.github.io'||!location.pathname.startsWith('/Dominion-Test/'))return;", "firebaseRoomPathPending!==DEFAULT_ROOM_CODE||(!window.DominionNativePush&&(location.hostname!=='jnilats33.github.io'||!location.pathname.startsWith('/Dominion-Test/'))))return;")
    )
    $html = $html.Replace("`r`n", "`n")
    foreach ($pair in $nativeHooks) {
        if ([regex]::Matches($html, [regex]::Escape($pair[0])).Count -ne 1) { throw "Missing or ambiguous native hook: $($pair[0])" }
        $html = $html.Replace($pair[0], $pair[1])
    }
    if ([regex]::Matches($html, [regex]::Escape('const edit = canChangeEntry(''aufgaben'',''edit'',t) && status === ''open'' ? ''<button onclick="editTask(\'''' + t.id + ''\'')" class="px-3 py-1 rounded-lg bg-white/10">Bearbeiten</button>'' : '''';')).Count -ne 1) { throw "Task card hook missing or ambiguous" }
    $html = $html.Replace('const edit = canChangeEntry(''aufgaben'',''edit'',t) && status === ''open'' ? ''<button onclick="editTask(\'''' + t.id + ''\'')" class="px-3 py-1 rounded-lg bg-white/10">Bearbeiten</button>'' : '''';', 'const edit = canChangeEntry(''aufgaben'',''edit'',t) && status === ''open'' ? ''<button onclick="editTask(\'''' + t.id + ''\'')" class="px-2 py-1 rounded-lg bg-white/10" title="Aufgabe bearbeiten" aria-label="Aufgabe bearbeiten">✎</button>'' : '''';')
    if ([regex]::Matches($html, [regex]::Escape('<div class="task-card-lock">'' + lock +')).Count -ne 1) { throw "Task card hook missing or ambiguous" }
    $html = $html.Replace('<div class="task-card-lock">'' + lock +', '<div class="task-card-lock flex items-center gap-1">'' + edit + lock +')
    if ([regex]::Matches($html, [regex]::Escape('+ buttons + reviewButtons + edit +')).Count -ne 1) { throw "Task card hook missing or ambiguous" }
    $html = $html.Replace('+ buttons + reviewButtons + edit +', '+ buttons + reviewButtons +')
    $html = $html.Replace('</body>', '<script src="native-version.js"></script><script src="native-push.js"></script></body>')
    [System.IO.File]::WriteAllText($index, $html, [System.Text.UTF8Encoding]::new($false))
    & npx.cmd cap sync android
    if ($LASTEXITCODE -ne 0) { throw "Capacitor sync failed." }
    Set-Location "$mobile\android"
    & .\gradlew.bat assembleDebug
    if ($LASTEXITCODE -ne 0) { throw "Android build failed." }
    Get-Item .\app\build\outputs\apk\debug\app-debug.apk | Select-Object Name, Length, LastWriteTime
} finally {
    Pop-Location
}
