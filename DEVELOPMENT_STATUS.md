# Dominion TEST – Technischer Entwicklungsstand

Stand 9. Dezember 2026 · Arbeitspaket C0.4

Diese Projektübergabe nach jedem abgeschlossenen Entwicklungspaket aktualisieren. Dabei Ausgangscommit, Fortschritt, Prüfbelege, offene Punkte und Wiedereinstieg festhalten. Die verbindlichen Entwicklungsrichtlinien stehen in [AGENTS.md](AGENTS.md). Die nachstehenden Arbeitspakete benötigen eine gesonderte Freigabe.

## Projektstand und Prüfbelege

| Status | Sachverhalt |
|---|---|
| Bestätigt | Dominion TEST · Repository `jnilats33/Dominion-Test` · Branch `feature/discretion-mode` · gesicherter Ausgangscommit `84d782fe1c75e627f7ff5a074137bb521a317783`. |
| Bestätigt | Zielversion **2.22.4**, Priorität **native Android-Anwendung**, gemäß Projektvorgabe und AGENTS.md. Die aktuelle Android-Buildkonfiguration führt **2.22.3** mit `versionCode 22203`. |
| Bestätigt | Lokale Regression unter Windows mit Node.js **26.13.1** in C0.4 erneut ausgeführt. **211 von 211** bestanden, davon 187 im Hauptlauf und 24 in den Reminder- und Native-Push-Tests. **4 von 4** Syntaxprüfungen bestanden. |
| Bestätigt | GitHub meldet für den Ausgangscommit erfolgreiche Push-Läufe von **Task upload recovery tests** und **Native role regression**. |
| Nicht separat nachgezählt | Die Übergabe nennt **37** neutralisierte HTML-Element-IDs und insgesamt **80** überarbeitete Rollenreferenzen seit J.1.5c.56.11. Die Änderungsschwerpunkte sind in der Git-Historie nachvollziehbar. |
| Offen | Praktische Abnahme auf Android-Geräten und die Release-Arbeitspakete unten. |

Bestehende Aktivierungssperren bleiben bestehen. PROD bleibt unangetastet. C0.4 umfasst ausschließlich die technische Dokumentation.

## Entwicklungsschwerpunkt J.1.5c.56

Interne Rollenidentität auf `role1` und `role2` ausrichten. `role-identity.js` stellt dafür `DominionRoleIdentity` bereit. Historische Kennungen an notwendigen Kompatibilitätsgrenzen erhalten. Historische Speicherkennungen bleiben ohne gesonderte Freigabe unverändert.

Die Git-Historie belegt Änderungen an HTML-IDs, Kommentaren, sichtbaren Rollenbezeichnungen, PIN-Funktionen, Aktivitätsstream und Filtern, Dashboard-Rollenvergleichen, Aufgabenberechtigungen und Anhängen sowie an Kalendervergleichen, Filtern und Anzeigenamen. Beispiele sind `403a46c` (DOM-IDs), `3b5ca4f` (Kommentare), `7e6e637` (PIN), `83e04bd` (Aktivitätsfilter), `925b0ad` (Dashboard), `41a8fdf` (Anhänge), `7d09e8a` (Kalenderanzeigenamen) und `765c6b4` (Kalenderfilter).

**Bestätigt:** `84d782f` ergänzt in `tests/task-upload-recovery.test.cjs` 32 Kalender-Prüfkonstellationen aus vier Betrachterkennungen, zwei Rollen, jeweils zwei Filterkennungen und zwei Diskretionszuständen sowie einen Fall für eine unbekannte Filterkennung. Die **33 zusätzlichen Konstellationen** sind Bestandteil der lokal erfolgreichen Suite und des erfolgreichen GitHub-Workflows **Task upload recovery tests**.

### Wiedereinstieg J.1.5c.56.12k

1. Regressionstests zur Kalendernavigation ergänzen.
2. Individuell konfigurierte Anzeigenamen und neutrale Anzeigenamen im Diskretionsmodus prüfen.
3. Kalender-Rollenreferenzen abschließend prüfen und notwendige historische Kompatibilitätskennungen von vermeidbaren Referenzen unterscheiden.

Danach folgen insbesondere Einkauf, Belohnungen, Verwaltung und Einstellungen.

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
node --check functions/index.js
node --check mobile/native-push.js
node --check mobile/native-version.js
node --check rule-tree.js
```

Der gezielte Upload-Testlauf ist bereits im Hauptlauf enthalten. **Task upload recovery tests** führt ihn in der CI separat aus. **Native role regression** kompiliert und prüft `DominionRoleIdentity` mit Temurin 21, JUnit 4.13.2 und Hamcrest. Beide Branch-Workflows laufen auf Ubuntu. Die Node-Workflows nutzen Node.js 22. Der lokale Node-Regressionslauf mit 26.13.1 benötigt keine installierten Projektpakete. `node_modules` fehlt in `mobile/` und `functions/`.

Die Android-Konfiguration verwendet Gradle **9.8.2**, Android Gradle Plugin **9.4.1**, Mindest-API **26** und Compile-/Target-API **37**. In C0.1 wurden Java 21, eine zwischengespeicherte Gradle-Distribution und ein lokales Android-SDK festgestellt. In jener Prüfsitzung fehlten `ANDROID_HOME`, `ANDROID_SDK_ROOT` und `mobile/android/local.properties`. Der Build-Einstieg leitet den SDK-Pfad aus `LOCALAPPDATA` ab, das in der Sandbox auf einen anderen Pfad zeigte. Android-Build, Gerätestests und Emulator-Integration wurden in C0.4 nicht ausgeführt.

## Offene Release-Arbeitspakete

1. Serverseitige Fristüberschreitungslogik abschließend prüfen.
2. Fehler bei der Regelerstellung durch Rolle 2 praktisch verifizieren.
3. Aufgabenanhänge auf Android praktisch abnehmen.
4. Responsive Dashboard-Darstellung abschließend prüfen.
5. Überarbeitete Regeleingabe integrieren und abnehmen.
6. Zeichenzähler auf Vollständigkeit prüfen.
7. Diskretionsmodus und Rollenneutralisierung abschließen.
8. Profilfunktionen und deren Schutzmechanismen abnehmen.
9. Vollständige Release-Regression durchführen.
10. Native TEST-APK erstellen und praktisch abnehmen.
11. Nach gesonderter Freigabe PROD-Übernahme und Release durchführen.
