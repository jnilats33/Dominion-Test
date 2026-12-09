# Dominion TEST – Technischer Entwicklungsstand

Stand 9. Dezember 2026 · UI-224-01

Diese Projektübergabe nach jedem abgeschlossenen Entwicklungspaket aktualisieren. Dabei Ausgangscommit, Fortschritt, Prüfbelege, offene Punkte und Wiedereinstieg festhalten. Die verbindlichen Entwicklungsrichtlinien stehen in [AGENTS.md](AGENTS.md). Die nachstehenden Arbeitspakete benötigen eine gesonderte Freigabe.

## Projektstand und Prüfbelege

| Status | Sachverhalt |
|---|---|
| Bestätigt | Dominion TEST · Repository `jnilats33/Dominion-Test` · Branch `feature/discretion-mode` · gesicherter Ausgangscommit `84d782fe1c75e627f7ff5a074137bb521a317783`. |
| Bestätigt | Zielversion **2.22.4**, Priorität **native Android-Anwendung**, gemäß Projektvorgabe und AGENTS.md. Die aktuelle Android-Buildkonfiguration führt **2.22.3** mit `versionCode 22203`. |
| Bestätigt | C0.14 unter Windows mit Node.js **26.13.1** geprüft. **231 von 231** Anwendungsregressionen bestanden, davon 205 im Hauptlauf und 26 in den Reminder- und Native-Push-Tests. Der zusätzliche Android-Asset-Test bestand. |
| Bestätigt | GitHub meldet für `20ff7a4c8e9025b72c6c8aa9b7b8609ac992ec18` erfolgreiche Push-Läufe von **Task upload recovery tests** und **Native role regression**. |
| Nicht separat nachgezählt | Die Übergabe nennt **37** neutralisierte HTML-Element-IDs und insgesamt **80** überarbeitete Rollenreferenzen seit J.1.5c.56.11. Die Änderungsschwerpunkte sind in der Git-Historie nachvollziehbar. |
| Bestätigt | Die original signierte native TEST-APK 2.22.3 / 22203 wurde datenerhaltend installiert. Die sechs manuellen Prüfungen aus C0.17 sind bestanden. |
| Bestätigt | C0.18 bestätigt nativen App Check, authentifizierten RTDB-Lesezugriff und den lesenden TEST-Callable für `role1` und `role2` auf der installierten C0.15-APK. |
| Offen | Android-Geräteabnahme von UI-224-01 und die verbleibenden Release-Arbeitspakete unten. |

Bestehende Aktivierungssperren bleiben bestehen. PROD bleibt unangetastet.

## Entwicklungsschwerpunkt J.1.5c.56

Interne Rollenidentität auf `role1` und `role2` ausrichten. `role-identity.js` stellt dafür `DominionRoleIdentity` bereit. Historische Kennungen an notwendigen Kompatibilitätsgrenzen erhalten. Historische Speicherkennungen bleiben ohne gesonderte Freigabe unverändert.

Die Git-Historie belegt Änderungen an HTML-IDs, Kommentaren, sichtbaren Rollenbezeichnungen, PIN-Funktionen, Aktivitätsstream und Filtern, Dashboard-Rollenvergleichen, Aufgabenberechtigungen und Anhängen sowie an Kalendervergleichen, Filtern und Anzeigenamen. Beispiele sind `403a46c` (DOM-IDs), `3b5ca4f` (Kommentare), `7e6e637` (PIN), `83e04bd` (Aktivitätsfilter), `925b0ad` (Dashboard), `41a8fdf` (Anhänge), `7d09e8a` (Kalenderanzeigenamen) und `765c6b4` (Kalenderfilter).

**Bestätigt:** `84d782f` ergänzt in `tests/task-upload-recovery.test.cjs` 32 Kalender-Prüfkonstellationen aus vier Betrachterkennungen, zwei Rollen, jeweils zwei Filterkennungen und zwei Diskretionszuständen sowie einen Fall für eine unbekannte Filterkennung. Die **33 zusätzlichen Konstellationen** sind Bestandteil der lokal erfolgreichen Suite und des erfolgreichen GitHub-Workflows **Task upload recovery tests**.

### Entwicklungspilot C0.5

Die folgende Zählung misst die Nettoabnahme der stringliteralen Vorkommen von `Master`, `Daisy` und `Sub` in `index.html`. Sie erfasst weder Bezeichner noch alle Änderungen an rollenabhängigen Verhaltenspfaden.

| Paket | Umgesetzt | Entfernte Stringliterale |
|---|---|---:|
| J.1.5c.56.12k | Kalenderfilter, Sprungnavigation und Planungsansicht auf neutrale interne Rollen ausgerichtet. Monatswechsel, Rollenaliase, Namenswechsel im Diskretionsmodus und HTML-Escaping geprüft. | 10 |
| J.1.5c.56.13 | Einkaufsberechtigungen und Sammelbereinigung auf bekannte Rollen gestützt. Eigene und fremde Artikel, Sperren sowie diskrete Artikel gemeinsam geprüft. | 6 |
| J.1.5c.56.14 | Einlösungsberechtigung, Punkteanzeige und Buchungsaktionen neutralisiert. Punktesaldo, Sichtbarkeit und Rollengrenzen geprüft. | 9 |
| J.1.5c.56.15 | Kataloge, Antragsansicht, Prüfung, Regelaktionen und Sperrbedienung auf zentrale Rollenvergleiche umgestellt. Katalogantrag und direkte Punktebuchung für beide Rollenalias-Formen geprüft. | 53 |
| J.1.5c.56.16 | Einstellungsnavigation, neutrale Namensfelder, Berechtigungsanzeige, PIN-Zuständigkeit und Profileigentümerschaft neutralisiert. Einstellungszugriff und bestehende Profiltests geprüft. | 34 |
| J.1.5c.56.17 | Modulübergreifendes Audit mit Korrekturen an Navigation, Abzeichen, Anzeigenamen und Autorenzuordnung. Neue Rollenregressionen in den Branch-Workflow aufgenommen. | 15 |

Insgesamt gingen die historischen Stringliterale von 198 auf 71 zurück. Die Web-App nutzt `DominionRoleIdentity` für Rollenvergleiche und Anzeige. Folgende Grenzen sind weiterhin relevant:

- **Persistenz und Synchronisierung:** Historische Rollenschlüssel in Kalenderformular und paarweiser Speicherung, Firebase-Feldern und -Historien, Präsenz und Aktivitätsfiltern, lokalen Filterpräferenzen sowie älteren PIN-, Namens- und Aufgabenfeldern bleiben kompatibel. `all` und `both` bezeichnen Filterzustände.
- **Wire-Format und Authentifizierung:** Functions, TEST-Rollenzuordnung und Android verwenden historische Kennungen am bestehenden Schnittstellenvertrag. Androids `DominionRoleIdentity.isLegacyRole` verlangt sie beim Push-Empfang bzw. bei der Registrierung. Die JavaScript-Schicht akzeptiert beide Aliasformen bei der internen Zuordnung. Eine gemeinsame Migration dieser Schnittstellen benötigt eine gesonderte Freigabe und Geräteabnahme.
- **Interne und sichtbare Referenzen:** Berechtigungsentscheidungen und sichtbare Rollennamen wurden in den bearbeiteten Stellen auf zentrale Rollenwerte bzw. konfigurierte Namen umgestellt. Restliche historisch benannte Variablen und Felder wie `masterLocked` hängen teils an Datenverträgen. Rein interne Namen können bei einer späteren Bereinigung separat geprüft werden.
- **Fixtures und Altbestand:** Test- und Importfixtures sowie die lokale Aufgabennormalisierung enthalten historische Ausgangswerte für Kompatibilitätsprüfungen. Diese Pfade wurden nicht auf Live-Daten ausgeführt.

### Empfohlener Wiedereinstieg

Für **UI-224-01** folgt nach gesonderter Freigabe die Sichtprüfung eines Builds mit der Layoutkorrektur auf einem schmalen Android-Gerät. Storage und tatsächliche Push-Zustellung bleiben praktische Prüfpunkte. Diskretionsmodus, Aufgabenanhänge und der Versionsschritt auf 2.22.4 benötigen die jeweilige Freigabe.

## UI-224-01 – Kopfbereich des Aktivitätsstreams

- **Umgesetzt.** Die bisherige einzeilige Flex-Anordnung kombinierte die Mindestbreite des Titels mit einer nicht schrumpfenden Bedienelementgruppe. Bei schmalen Fenstern reichte die Kartenbreite dafür nicht aus. Lange Rollenbezeichnungen ohne Trennstellen konnten zusätzlich aus dem Namensbadge im Eintrag herausragen.
- Der Kopf lässt Titel und Bedienelemente bei Platzmangel in zwei Zeilen fließen. Auf schmalen Fenstern hält ein kleinerer horizontaler Abstand die vier Bedienelemente und den Zähler in einer gemeinsamen Zeile. Der Statuspunkt behält seine runde Form. Namen im Eintrag dürfen umbrechen. Filter, Rollenzuordnung und Aktionen nutzen die bestehenden Handler.
- **Geprüft.** Microsoft Edge renderte das unveränderte und überarbeitete Markup mit den Originalstilen bei 320, 360, 390, 412, 768 und 1280 CSS-Pixeln. Maßgeblich waren ein Standardfall und ein Fall mit langen synthetischen Rollennamen, einem dreistelligen Zähler und allen Bedienelementen. Nach der Korrektur lagen Kopf und Namensbadges bei allen Breiten innerhalb der Karte. Die Browserprüfung lief mit einer isolierten Kartenansicht ohne Firebase-Verbindung. Zwei gezielte Regressionstests ergänzen die Browserprüfung. Die Geräteabnahme der Korrektur ist offen.

## C0.15 bis C0.18 – Native TEST-APK und Geräteabnahme

- **C0.15 · Build.** Der Debug-Build aus `20ff7a4c8e9025b72c6c8aa9b7b8609ac992ec18` verwendet Paket `app.dominion.mobile.test`, Version **2.22.3**, Buildcode **22203** und Mindest-/Ziel-API **26/37**. Die separat abgelegte Originalsignatur wurde mit `apksigner` für v2 und v3 bestätigt. Die APK-SHA-256 lautet `1CC263C49E9664703C4967165D5F2CD0082F97C4F2EAAC5C4EE5C147565900C5`. Die 13 Projekt-Web-Assets, die App-Check-Bridge und beide Aktivierungssperren wurden im Artefakt geprüft. Lokal bestanden 231 Node-Regressionen, acht Syntaxprüfungen, der Asset-Test und der Build-Preflight. Gradle meldete die Unit-Tests als aktuell mit drei bestandenen Tests in den vorhandenen Berichten.
- **C0.16 · Update und Start.** Das datenerhaltende Update per `adb install -r` auf Android 17 (API 37) meldete Erfolg. Paketdaten, Originalzertifikat und SHA-256 der installierten Basis-APK wurden bestätigt. Der Kaltstart war im erfassten Prüfzeitraum frei von Abstürzen, JavaScript-, Bridge- und App-Check-Fehlern. Alle drei Firebase-Apps verwendeten den nativen Provider. Ein nach dem Update neu ausgestelltes TEST-Token wurde im Speicher verifiziert. RTDB-Lesezugriff und `getTestPushPreferences` waren mit einer aktiven Sitzung erfolgreich. C0.16 hält keine neutrale Rollenkennung für diese Sitzung fest. 23 gezielte lokale Regressionstests bestanden.
- **C0.17 · Manuelle Abnahme, 6/6 bestanden.** Der Anwender bestätigte P1 App-Start, P2 Erhalt der lokalen Einstellungen, P3 erste Rolle, P4 Rollenwechsel, P5 zweite Rolle und P6 Push-Einstellungen.
- **C0.18 · Technische Rollenabnahme.** Die installierte Basis-APK stimmt bytegenau mit C0.15 überein. Da C0.16 keine Rollenkennung festhielt, wurden zuerst `role2` und nach dem manuellen Wechsel `role1` geprüft. Für beide Rollen waren die lokale Android-TEST-Herkunft, der native App-Check-Provider in allen drei Firebase-Apps und die Signatur und Gültigkeit des TEST-Tokens bestätigt. Der authentifizierte RTDB-Lesezugriff auf den isolierten TEST-Raum und der lesende Callable `getTestPushPreferences` waren jeweils erfolgreich. Im Beobachtungsfenster der erfolgreichen Läufe traten keine Authentifizierungs-, Berechtigungs-, App-Check-, Bridge- oder ungefangenen JavaScript-Fehler auf. Der erste Versuch bei inaktivem Bildschirm zeigte eine getrennte RTDB-Verbindung bzw. ein RTDB-Timeout und einen DNS-Fehler beim Callable. Die Wiederholung in der sichtbaren App war erfolgreich. Es gab keine fachlichen Schreibtests.

## C0.14 – Native App-Check-Integration

- Die bereits installierte, mit dem ursprünglichen TEST-Zertifikat signierte APK aus C0.12 lieferte ein gültiges natives App-Check-Token. Signatur gegen öffentliche Firebase-Schlüssel, Android-App-ID, TEST-Projekt, Ablauf und Ausstellung nach dem Update wurden im Speicher verifiziert. Die Firebase-Registrierung bestätigt Paketkennung und TEST-Zertifikat.
- Lesender Stand der bestehenden TEST-Richtlinie. Nicht aus Google Play erkannte Versionen sind zulässig, das Feld für eine verpflichtende Play-Lizenz ist nicht gesetzt, die Mindestgeräteerkennung lautet `NO_INTEGRITY` und die Token-Laufzeit beträgt 3600 Sekunden. App Check meldet `UNENFORCED` für Authentication, Realtime Database und Cloud Storage. Die neun freigegebenen TEST-Callables verlangen im Quellcode weiterhin `enforceAppCheck: true`. Die Richtlinie wurde unverändert übernommen.
- GitHub Pages nutzt weiter reCAPTCHA Enterprise und Web-FCM. Die bestätigte native TEST-WebView nutzt für die Standard-App und beide Rollen-Apps den Web-SDK-CustomProvider mit nativen Play-Integrity-Tokens. Ein abgelehntes oder abgelaufenes Token sperrt die nativen Sitzungspfade und trennt den Raum-Listener. Die Java-Bridge prüft vor Anfrage und Rückgabe die lokale TEST-WebView. Die native Callable-Liste bleibt erhalten. Der Build deaktiviert die Capacitor-Bridge-Protokollierung, um Tokenantworten aus Logs herauszuhalten.
- Der Web-reCAPTCHA-Provider war die wahrscheinliche Ursache der `cancelled`-Folgemeldung auf Android. Beim C0.16-Kaltstart wurde reCAPTCHA nicht geladen, und die frühere Folgemeldung trat im Prüfzeitraum nicht auf. Der Projektleiter bestätigte für den installierten C0.12-Stand Sichtprüfung 5/5 und Rollenprüfung R1–R9 9/9.

## C0.8 – Herkunfts- und Schreibpfad-Audit

Für reguläre TEST-Schreibvorgänge akzeptiert die Web-App weiterhin das HTTPS-TEST-Verzeichnis auf GitHub Pages. Der native Pfad verlangt die lokale HTTPS-Herkunft der Capacitor-WebView, Android und eine von `DominionUpdate.getVersion()` gemeldete TEST-Paketkennung. Der Aufruf benutzt die vorhandene native Brücke. Es wurde kein Java-Plugin erweitert.

Zusätzlich müssen der isolierte Raum, die konfigurierte TEST-Firebase-App, die aktuelle Benutzeridentität und die bestätigte Rollenzuordnung übereinstimmen. Für Schreibvorgänge wird die aktuelle Datenbankreferenz mit der erwarteten Raumreferenz aus derselben App verglichen. Das Laufzeitsignal ist eine clientseitige Eingrenzung. Fachliche Berechtigungen, Firebase-Regeln, App Check, Konfliktsperren und Transaktionsbedingungen gelten weiterhin.

| Gruppe | Geprüfte Pfade und Entscheidung |
|---|---|
| Reguläre Synchronisierung | `updateAuthenticatedFirebaseSync`, `persistState`, `persistChat`, `startPresence`. Gemeinsame TEST-Prüfung beim Anhängen des Raum-Listeners bzw. vor Schreibzugriffen. Der generische Collection-Pfad umfasst Einkauf, Kalenderstatus und Löschungen, Aufgabenbearbeitung, Kataloge und Antragsentwürfe, Strafbuch, Punkteverwaltung, berechtigte Einstellungen und den Aktivitätsstream. |
| Fachliche Transaktionen | `commitCalendar`, `isTaskCreationTestEnvironment`, `closeTaskAtomically`, `processTaskDeadlines`, `confirmRedemption`, `closeRedemption`. Die vorhandenen Rollen-, Ausgangsdaten- und Konfliktbedingungen bleiben bestehen. |
| Regeln und Antragsentscheidungen | `commitRuleMove`, `toggleRuleLock`, `proposeRuleEdit`, `proposeRuleMove`, `requestRuleDelete`, `addRuleChild`, `decideMgmtApplication`, `acknowledgeMgmtDecision`. Das native TEST-Fenster kann die regulären Pfade verwenden. Verlauf, Sperrvererbung und Punktebuchungen bleiben an die vorhandenen Transaktionen gebunden. |
| Diagnose und Administration | Konfliktansicht und Serverdiagnose, Zählerprüfung, Präsenz-Sicherheitstest, Geräteeinstellungen und lokale Firebase-/Backup-Einstellungen geprüft. Die gemeinsamen nativen Schreibbedingungen ersetzen die spezielleren Diagnosebedingungen nicht. |
| Datenreparatur und Wiederherstellung | Zähler- und Strafnummernreparatur, Konfliktwiederherstellung, Wiederherstellung zurückgezogener Aufgaben, Push-Test-Reparatur sowie das bereits native Anhangs-Recovery wurden geprüft. Bestehende Beschränkungen bleiben erhalten. |
| Test und Entwicklung | Regel-Fixture-Import, Testdatenimport und Entwicklungspunktestand bleiben an die bestehende Entwicklungsfreigabe und die Web-Herkunft gebunden. |
| Gesperrte bzw. lokale Funktionen | Diskretionsmodus und das Speichern von Aufgabenanhängen bleiben gesperrt. Die Profilbearbeitung bleibt Sitzungsvorschau. Das vorbereitete Profilbild-Speichermodul erhält keine neue Anbindung. |

Die native Callable-Liste enthält zusätzlich genau `lovenseTestGetStatus`, `lovenseTestCreatePairing` und `lovenseTestDisconnect`. Sie nutzt die bereits vorhandenen Aufrufe des Gerätepanels. Die serverseitige Rolle-2-Prüfung und App-Check-Pflicht sowie die ausdrückliche Zustimmung zur Kopplung blieben bestehen. Der HTTP-Callback ist kein nativer Callable. Native Aufrufe und Push-Registrierung prüfen die bestätigte Laufzeit und aktive Rollensitzung. Die Bereinigung einer früheren Push-Bindung bleibt an das Benutzerkennzeichen der vorherigen App und die serverseitige Geräteprüfung gebunden.

## Technische Architektur

| Bereich | Einstieg und Abhängigkeiten |
|---|---|
| Weboberfläche | `index.html` bündelt Oberfläche und Anwendungslogik. `role-identity.js` normalisiert Rollen, `rule-tree.js` kapselt Regelbaumlogik, `firebase-messaging-sw.js` unterstützt Web-Push. |
| Native Android-App | `mobile/capacitor.config.json`, `mobile/package.json` und `mobile/build-android.ps1` verbinden die Weboberfläche mit dem Android-Projekt unter `mobile/android/`. Capacitor Core und Android verwenden **9.1.0**. Die Java-Klassen umfassen Rollenidentität, Push, App Check und Updates. |
| Diskretion und lokale Inhalte | `mobile/discretion.js`, `mobile/discretion-controller.js` und `mobile/discretion-pin.js` kapseln den Diskretionsmodus. `mobile/private-files.js`, `mobile/file-policy.js` und die Profilbildmodule behandeln lokale Dateien und Profilbilder. |
| Firebase | `firebase.json` und `functions/index.js` sind Einstiegspunkte für Konfiguration und Backend. `functions/lovense.js` kapselt die Lovense-Integration. Die Functions deklarieren Node.js 22, `firebase-admin` 13 und `firebase-functions` 6 als Hauptversionen. |
| Qualitätssicherung | `tests/`, `functions/test/`, `mobile/test/` und die nativen Android-Tests enthalten Regressionen. `functions/integration/` enthält zusätzliche Emulator-, HTTP- und Berechtigungsprüfungen. Workflowdefinitionen liegen unter `.github/workflows/`. |

## Tests und lokale Umgebung

Vom Repository-Wurzelverzeichnis aus:

```text
node --test tests/*.test.cjs
node --test functions/test/reminders.test.js mobile/test/native-push.test.js
node --test tests/task-upload-recovery.test.cjs
node --test tests/task-upload-recovery.test.cjs tests/role-neutrality.test.cjs tests/native-test-runtime.test.cjs tests/native-app-check.test.cjs mobile/test/native-push.test.js
node --test mobile/test/android-assets.test.js
node --check functions/index.js
node --check mobile/native-push.js
node --check mobile/native-version.js
node --check rule-tree.js
```

Die gezielten Upload- und Rollenregressionen sind bereits im Hauptlauf enthalten. **Task upload recovery tests** führt beide und den Android-Asset-Test in der CI aus. **Native role regression** kompiliert und prüft `DominionRoleIdentity` mit Temurin 21, JUnit 4.13.2 und Hamcrest. Beide Branch-Workflows laufen auf Ubuntu. Die Node-Workflows nutzen Node.js 22. Die Node-Anwendungsregressionen benötigen keine installierten Projektpakete.

### Android-Buildgrundlage C0.7

- Die passende TEST-`google-services.json` wurde aus dem älteren lokalen TEST-Checkout übernommen und bleibt Git-ignoriert. Gradle prüft weiterhin TEST-Firebase-Projekt und Paketkennung.
- `npm ci` in `mobile/` installiert die im Lockfile festgelegte Capacitor-CLI **9.1.0** und die Projektabhängigkeiten. Die CLI benötigt Node.js **24 oder neuer**. Das Buildskript verwendet direkt die lokale CLI.
- Das Skript berücksichtigt `JAVA_HOME`, `ANDROID_HOME` und `ANDROID_SDK_ROOT`. Es prüft ein zur Toolchain passendes JDK, die konfigurierte Android-Plattform und Build Tools **36.0.0**. Die Android-Konfiguration verwendet Gradle **9.8.2**, AGP **9.4.1**, Mindest-API **26** und explizit angebundene Compile-/Target-API **37**. Lokal geprüft mit Temurin **21.0.13.1** und SDK **37.0**.
- `-PrepareAssetsOnly` erzeugt ausschließlich `mobile/www` aus dem aktuellen Quellstand. Der Asset-Test prüft die Entfernung alter generierter Dateien, die kopierten Module, die Versionsanzeige, alle nativen HTML-Hooks und beide Aktivierungssperren.
- `powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\mobile\build-android.ps1 -CheckOnly` synchronisiert die Web-Assets und prüft den Gradle-Wrapper sowie die Offline-Verarbeitung des Debug-Manifests. Die Richtlinie gilt für den gestarteten Prozess. Die Prüfung umfasst keine APK-Erzeugung, vollständige Kompilierung, Signierung oder Geräteabnahme.
- Lokal bestätigt: Gradle-Wrapper und Google-Services-Verarbeitung erfolgreich, zusammengeführtes Debug-Manifest mit Paket `app.dominion.mobile.test`, Mindest-API 26 und Ziel-API 37. Alle 13 projektspezifischen Web-Assets stimmen nach dem Sync bytegenau mit `mobile/www` überein. Gradle meldet veraltete Funktionen mit Blick auf Gradle 10.

## Offene Release-Arbeitspakete

- **UI-224-01 · Geräteabnahme offen.** Layoutkorrektur implementiert und im Browser geprüft. Die installierte C0.15-APK enthält weiterhin den vorherigen Stand.

1. Serverseitige Fristüberschreitungslogik abschließend prüfen.
2. Fehler bei der Regelerstellung durch Rolle 2 praktisch verifizieren.
3. Aufgabenanhänge auf Android praktisch abnehmen.
4. Responsive Dashboard-Darstellung abschließend prüfen.
5. Überarbeitete Regeleingabe integrieren und abnehmen.
6. Zeichenzähler auf Vollständigkeit prüfen.
7. Diskretionsmodus und Rollenneutralisierung abschließen.
8. Profilfunktionen und deren Schutzmechanismen abnehmen.
9. Vollständige Release-Regression durchführen.
10. Nativen Build der Zielversion 2.22.4 erstellen und praktisch abnehmen.
11. Nach gesonderter Freigabe PROD-Übernahme und Release durchführen.
