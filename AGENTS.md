# Dominion TEST – C0.3: Verbindliche Entwicklungsrichtlinien

## 1. Projektidentität

- Projekt: Dominion
- Aktuelle Zielversion: 2.22.4
- Priorität: Native Android-Anwendung
- Repository: jnilats33/Dominion-Test
- Aktiver Entwicklungsbranch: feature/discretion-mode
- Arbeitsverzeichnis: Wurzelverzeichnis des lokalen TEST-Checkouts
- Gesicherter Ausgangscommit: 84d782fe1c75e627f7ff5a074137bb521a317783

## 2. Organisation der Entwicklungsarbeit

Die fachliche Projektleitung, Konzeption, Anforderungsdefinition, strategische Planung und übergeordnete Dokumentation erfolgen durch den Projektverantwortlichen gemeinsam mit seinem ChatGPT-Assistenten.

Codex übernimmt die technische Umsetzung freigegebener Arbeitspakete.

Arbeitspaketnummern sind konsequent beizubehalten und in Abschlussberichten anzugeben.

## 3. Eigenständigkeit

Innerhalb eines ausdrücklich freigegebenen Arbeitspakets darf Codex eigenständig:

- Quellcode analysieren.
- Betroffene Dateien bearbeiten.
- Technisch notwendige Detailentscheidungen treffen.
- Automatisierte Tests ergänzen und ausführen.
- Fehlerursachen analysieren.
- Fehler beheben und Tests wiederholen.
- Zusammenhängende Implementierungsschritte ohne erneute Zwischenbestätigung abarbeiten.

Keine unnötigen Rückfragen bei eindeutig definierten Anforderungen.

Rückfragen sind erforderlich bei fachlichen Unklarheiten, erheblichen Architekturentscheidungen, nicht auflösbaren Fehlern, notwendigen zusätzlichen Berechtigungen oder Änderungen außerhalb des freigegebenen Arbeitsumfangs.

Commits und Pushes sind zulässig, sofern sie durch den jeweiligen Arbeitsauftrag ausdrücklich freigegeben wurden.

## 4. Schutz der Produktivumgebung

- Strikte Trennung von TEST und PROD.
- Keine Änderungen am produktiven Repository.
- Keine produktiven Datenbankzugriffe.
- Keine Deployments ohne ausdrückliche Freigabe.
- Keine Datenmigrationen ohne ausdrückliche Freigabe.
- Keine eigenmächtige Aktivierung vorbereiteter Funktionen.
- Bestehende Aktivierungssperren bleiben erhalten.
- Keine destruktiven Git-Befehle, Force-Pushes oder ungeprüften Branchwechsel.
- Keine Offenlegung von Zugangsdaten, Tokens oder Schlüsseln.

## 5. Entwicklungsphilosophie

- Nachhaltigkeit und Qualität haben Vorrang vor kurzfristiger Geschwindigkeit.
- Fehlerursachen beheben, nicht lediglich Symptome unterdrücken.
- Bestehende Funktionalität erhalten.
- Änderungen möglichst in fachlich zusammenhängenden Paketen durchführen.
- Keine unnötigen Refactorings außerhalb des Arbeitsauftrags.
- Bestehende Architektur und Gestaltungskonventionen berücksichtigen.
- Keine Testabschwächungen zur künstlichen Herstellung grüner Testergebnisse.

## 6. Rollenidentität und Diskretionsmodus

- Interne Rollenidentität auf role1 und role2 ausrichten.
- Die zentrale DominionRoleIdentity verwenden.
- Historische Rollenkennungen an notwendigen Kompatibilitätsgrenzen weiterhin unterstützen.
- Keine eigenmächtige Migration historischer Speicherkennungen.
- Individuell konfigurierbare Anzeigenamen berücksichtigen.
- Keine unnötigen fest codierten persönlichen Namen.
- Diskrete Inhalte dürfen bei aktivem Diskretionsmodus nicht unbeabsichtigt sichtbar werden.
- Berechtigungen, Sichtbarkeit und serverseitige Prüfungen dürfen nicht abgeschwächt werden.

## 7. Qualitätssicherung

Vor Abschluss eines Implementierungspakets:

- Betroffene Quellcodebereiche prüfen.
- Relevante Syntaxprüfungen durchführen.
- Gezielte Regressionstests ausführen.
- Vollständige verfügbare lokale Regressionstests ausführen.
- Fehler innerhalb des freigegebenen Arbeitsumfangs eigenständig beheben.
- Nach Fehlerkorrekturen erneut testen.
- Git-Diff auf unbeabsichtigte Änderungen prüfen.
- Bei freigegebenem Push anschließend die GitHub-CI-Ergebnisse prüfen.

Bestehende Testbefehle:

node --test tests/*.test.cjs

node --test functions/test/reminders.test.js mobile/test/native-push.test.js

Die CI-Umgebung verwendet Node.js 22. Abweichende lokale Laufzeitversionen sind im Ergebnisbericht anzugeben.

Automatisierte Tests ersetzen nicht die praktische Abnahme auf Android-Geräten.

## 8. Dokumentation und Abschlussberichte

Jedes Arbeitspaket endet mit einem strukturierten deutschsprachigen Bericht:

- Arbeitspaketnummer und Zielsetzung.
- Tatsächlich durchgeführte Änderungen.
- Betroffene Dateien.
- Testergebnisse.
- Gegebenenfalls Commit-IDs und CI-Ergebnisse.
- Offene Punkte und technische Hindernisse.
- Getroffene technische Entscheidungen.
- Bestätigung, dass PROD unangetastet blieb.
- Empfohlener nächster Entwicklungsschritt.

Keine erfolgreich abgeschlossenen Prüfungen behaupten, die nicht tatsächlich durchgeführt wurden.
