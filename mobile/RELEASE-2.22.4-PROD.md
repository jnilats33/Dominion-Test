# C0.52-A · Dominion 2.22.4 PROD-Freigabevorbereitung

## Bestätigter Ausgangsstand

Lesende Momentaufnahme am 11. Dezember 2026. TEST-Codegrundlage `2f63f679bf4dd7c2f590a92d977953a1050adfae` auf `feature/discretion-mode`. TEST RC1 22205 wurde in C0.49 technisch und C0.50 praktisch abgenommen. Der veröffentlichte TEST-Kanal bietet 22204 an.

- **Quellcode.** `jnilats33/Dominion`, GitHub-`main` bei `c8155ac242308c2598d9a153e80343655d72a9ef`. `release/android-2.22.3` lokal und entfernt bei `00bca3b6a1050a789902524c9df879a7a8d6e950`. Zwei generierte Capacitor-Dateien und lokale Functions-Abhängigkeiten weichen im alten Checkout ab. Den späteren Build aus einem frischen Export des ausgewählten Commits erstellen. Das veröffentlichte Manifest attestiert keinen Quellcommit der APK.
- **APK und Verteilung.** Zwei lokale Kopien bytegleich. `app.dominion.mobile`, 2.22.3 / 22203, Min/Target 26/37, minifizierter Release, ein Signierer, APK-Schema v2. Originalzertifikat SHA-256 `9B99B80FD0B93F331F008C7E82A7EAE4D633D841B737CFC515A2ADB04E83BFDD`. APK 1.575.571 Byte, SHA-256 `5DBFE71315653DE18327564248407E3BBE9B1A87099AC4428908375B7E586572`. Live-Manifest `updates/production/manifest.json` aktiv auf 22203 mit diesem SHA-256, Generation `1796586538957844`. APK-Objekt Generation `1796586369621951` stimmt per Größe und MD5 mit lokaler APK überein. Das Repository-Manifest ist deaktiviert.
- **Firebase.** Beide Android-Apps im Projekt `dominionapp-45bfa`, gemeinsame RTDB-Instanz und Bucket `dominionapp-45bfa.firebasestorage.app`. Zwei explizite Räume bei geschlossener RTDB-Wurzel. Beide Raumregeln binden dieselben zwei UID-/Claim-Paare (`dominionTestRole`). Keine direkte Freigabe für `profilesPrivate`. Der PROD-Profilteilbaum ist leer. Storage erlaubt Einzelabrufe in beiden Updatepräfixen für denselben UID-/Rollen-Guard. List und Client-Schreibrecht sind gesperrt. App-ID-Isolation ist damit nicht belegt. PROD verwendet nativ Play Integrity, der aktuelle dienstweite App-Check-Stand und die Attestierungsrichtlinie waren nicht einsehbar.
- **Live-Backend.** PROD-Push, Präferenzen, Reminder und Trigger für Chat, Aufgaben, Kalender, Regeln, Anträge und Punkte sind vorhanden. PROD-Pendants für Profile, diskrete Push-Geräteeinstellung und serverseitige Fristen fehlen. TEST-Fristjob blieb pausiert.
- **Bestand.** 10 PROD-Aufgaben, fünf offen und fünf erledigt. Alle Fristen sind parsebar, jüngste Frist `2026-12-09T01:15:00Z`. Sechs numerische Verwaltungszähler, Aufgabenzähler 15 und Nummernfelder bei allen zehn Aufgaben. 30 Ledger-Einträge, davon eine Fristbuchung, und zwei Löschmarker. Historische Schlüssel, Nummernformate und Buchungen erhalten. Keine Rohdaten oder UID-Werte dokumentiert.

## Readiness-Matrix

| Bereich | Einstufung | Release-Gate |
|---|---|---|
| Paket, Zertifikat, Verteilung | Bereits vorhanden | Ausgang 22203 bestätigt. Ziel `2.22.4 / 22204` vor Build gegen Live-Kanal abgleichen. Original-PROD-Signatur und Datenerhalt nachweisen. |
| Regeln, Anträge, Punkte | Technisch nachzuweisen | C0.43 gezielt auf PROD-Rollen und Altformate übertragen. Eigentümer, Sperren, Anträge, Ledger-Idempotenz und Synchronisation bestätigen. |
| Profile, Diskretion und Push | Anpassung erforderlich | Geschützte PROD-Callables und verifizierte PROD-App-ID verwenden. Private Felder, Revisionen, Diskretionsschutz und bestehende Push-Funktionen abnehmen. |
| RTDB-, Auth- und Storage-Isolation | Anpassung erforderlich | Kreuztests zwischen beiden Apps und Rollen müssen die Zieltrennung nachweisen. Die heutige gemeinsame UID-Bindung reicht dafür nicht aus. |
| Serverseitige Fristen | Blockiert bis C0.51-Fristtest | Echte Buchung bei geschlossenen TEST-Clients, Wiederholung und Rücknahme nachweisen. PROD anschließend zuerst schreibinaktiv vorbereiten. |
| Lovense, Anhänge, Profilbilder | Technisch nachzuweisen | Reproduzierbarer Ausschluss aus UI, Brücken und PROD-Deploy-Allowlist. Beide übrigen Aktivierungssperren erhalten. |
| News, Verteilung, SEC-224-01 | Technisch nachzuweisen | Aktive Funktionen mit Texten und Manifest abgleichen, reguläre und neutrale Ansicht prüfen. Verteilweg mit aktivem Play Protect abnehmen. |
| Build, Signierung, Backend und Publikation | Nur nach gesonderter Freigabe ausführbar | Separate Freigaben für PROD-Implementierung, APK, Backend, Regeln, Installationsprobe, Veröffentlichung und Scheduler. |

## Kürzester sicherer Kandidatenpfad

1. C0.51 ausführen, sobald das TEST-Fenster freigegeben ist. Parallel den bestätigten PROD-Commit als Basis auswählen. C0.43–C0.46 sowie relevante RC1-Korrekturen für Medien, Versand, Updater und Update-News gezielt integrieren. Bestehende PROD-Verträge für Auth, Daten, Updater und Push beibehalten. TEST-Endpunkte und Konfigurationsdateien nicht pauschal übernehmen.
2. Paket, Originalsignatur, Firebase-App-ID, native Play-Integrity-Anbindung, zulässigen Web-Provider, Raum, Bucket und Updatekanal vor Asset-Erzeugung validieren. Minifizierten Release-Build im isolierten Export planen. Lockfiles, SDK/JDK und Buildprotokoll erfassen. TEST-Endpunkte und Debug-Provider müssen den PROD-Build abbrechen lassen.
3. Automatisches Lovense-Gate für PROD. Build schließt Geräte-Menü, Timer und Callable-Freigaben aus. Test prüft UI, Web- und Native-Brücken, APK-Inventar und Function-Allowlist auf erreichbare Aufrufpfade. Bei fehlender oder mehrdeutiger Transformation abbrechen. Historische Texte erhalten und als historische Hinweise kennzeichnen.
4. App-Check-App-ID vom Server übernehmen und Auth-Rolle, UID und Raum unabhängig prüfen. Geschützte Profile zunächst im Emulator mit synthetischen Konten prüfen. Eigene Daten erlaubt, Gegenrolle nur freigegebene Felder, Fehlfälle bei fehlender Attestierung, falscher App-ID/UID/Rolle, direktem RTDB-Zugriff, Sitzungswechsel und Revisionskonflikt. Bei gemeinsamer RTDB und Storage auch Kreuztests mit gültiger UID. Reicht eine gezielte Isolation im bestehenden Projekt nicht, Trennung der TEST-Identitäten bzw. Umgebungen separat freigeben.
5. Diskretion einschließlich PIN-Kontobindung, Sperrzeit, Ablauf und asynchroner Antworten prüfen. Push, Sperrbildschirm, App-Wechsler und Update-News einbeziehen. Chat-Sonderfälle priorisieren. Zuerst Rollenwechsel und Kaltstart mit ausstehendem Versand, danach Netzabbruch während Übertragung und Wiederverbindung. Keine Rollenverwechslung, falsche Bestätigung oder Duplikate.
6. Finalen Kandidaten mit `apksigner`, SHA-256, Paket, höherem Buildcode, Assets, Sperren und datenerhaltendem Update vom echten PROD-Vorgänger bestätigen. SEC-224-01 bleibt offen. Beim vorgesehenen Verteilweg Play Protect aktiv lassen, exakten Befund erfassen und bei Blockade oder Schädlichkeitsmeldung stoppen. [Google Play Protect](https://support.google.com/android/answer/2812853?hl=en-EN)

## Datensicherung, Aktivierung und Rückfall

- Standardweg ohne Bestandsmigration. Keine TEST-Daten kopieren und keine Nummern neu vergeben. Additiven Profilpfad `profilesPrivate/<PROD-Raum>/<verifizierte UID>` erst beim autorisierten Speichern befüllen. Rollenalias, aktuelle UID, Feldsichtbarkeit und Revision abgleichen.
- Vor genehmigtem Eingriff konsistente Sicherung von PROD-Raum und relevanten Nebenpfaden erstellen. Aufgaben, Nummernkreise, Ledger, Löschmarker, Profile, Regeln, Function-Revisionen, Scheduler, Manifest und APK-Generation erfassen. Rohdaten verschlüsselt, zugriffsbeschränkt und außerhalb Git. SHA-256 je Export, Snapshot-Zeit, Quellgeneration und geprüften Restore in isolierter Umgebung dokumentieren.
- Nach Freigabe nur PROD-Callables für Profile und diskrete Push-Geräteeinstellung ergänzen. Bestehende Trigger und Reminder behalten. Frist-Function nach C0.51 zuerst mit leerer Startgrenze ausrollen. PROD-Grenze erst im genehmigten Fenster aus einem frischen Snapshot strikt nach allen historischen und vorhandenen Fristen bestimmen. TEST-Grenze dient nicht als PROD-Wert. Bei unklarem Ausschluss alter schreibender Clients pausiert lassen.
- Wiederanlauf mit derselben Grenze und denselben Zyklusschlüsseln. Bei Abweichung zuerst pausieren, laufende Aufrufe abwarten, Startgrenze entfernen und Konfiguration prüfen. Neuere fachliche Änderungen per gezielter Analyse erhalten. Ein pauschaler Snapshot-Restore würde sie überschreiben und bedarf einer separaten Entscheidung.
- Publikation zuletzt. Originalmanifest und APK erhalten, Zielobjekt unter neuem Namen ablegen, Hash und Zertifikat nach Download prüfen. Manifest per Generationsvorbedingung aktualisieren. Bei Rückfall das neue Angebot stoppen oder die gesicherte Manifestgeneration wieder aktivieren. Für bereits aktualisierte Geräte eine datenerhaltende Korrektur-APK mit Originalzertifikat und höherem PROD-Buildcode vorsehen.

## Update-News 2.22.4 · Entwurf für den finalen PROD-Freigabestand

Die folgenden Texte sind erst nach den jeweiligen Freigabeprüfungen verwendbar. Das Veröffentlichungsdatum wird aus dem tatsächlichen Release übernommen.

**Reguläre Fassung**

- **Regeln und Anträge.** Rolle 2 kann Regeln im Rahmen ihrer Berechtigungen anlegen. Prüfung, Nachbesserung, Freigabe und Ablehnung greifen zusammen. Vorgesehene Punkte werden zum richtigen Zeitpunkt einmalig gebucht.
- **Aufgaben.** Freigegebene neue Aufgabenfristen werden auch bei geschlossener App serverseitig verarbeitet. Status, Verlauf und die zugehörige Punktebuchung bleiben konsistent.
- **Profile.** Beide Rollen können Textangaben speichern und gezielt freigeben. Private Angaben bleiben geschützt und gespeicherte Werte sind nach einem Neustart wieder verfügbar.
- **Diskrete Ansicht.** Neutrale Darstellung, PIN und Kontowiederherstellung schützen Inhalte. Vorschauen und Änderungshinweise berücksichtigen die gewählte Ansicht.
- **Chat.** Bilder können geöffnet und vergrößert werden. Audioaufnahme und Wiedergabe sind auf Android integriert. Ein Status zeigt wartende, laufende, fehlgeschlagene und bestätigte Nachrichten an.
- **Android und Synchronisation.** Der Aktivitätsstream passt sich schmalen Displays an. Der Update-Abruf ist an die App, die Anmeldung und die Integritätsprüfung gebunden. Rollenwechsel, Synchronisation und Benachrichtigungen wurden abgestimmt.

Den Fristsatz erst aufnehmen, wenn der PROD-Fristdienst tatsächlich aktiviert ist. Profil-, Diskretions- und Updater-Hinweise ebenso an die jeweiligen Produktions-Gates binden. Aufgabenanhänge, persistente Profilbilder und Lovense sind nicht Teil der verfügbaren Neuerungen. TEST 22205 hat den Diskretionsmodus für die Abnahme, TEST-Profil-Callables und die praktisch bestätigten RC1-Funktionen. Der TEST-Fristjob ist schreibinaktiv. Der veröffentlichte TEST-Buildcode ist weiterhin 22204, der veröffentlichte PROD-Buildcode 22203.

**Neutrale Fassung**

> Dominion 2.22.4 enthält Verbesserungen für Android, Darstellung und Zuverlässigkeit.

**Kompatibilität und Checkliste**

- Versionshistorie und bisherige Veröffentlichungsdaten vollständig erhalten. Die beiden Live-Manifeste sind Quellen für ältere Änderungshinweise. Vor dem späteren Manifestwechsel die bislang veröffentlichten Fassungen samt Datum und Generation sichern. Das lokale TEST-Frontend bewahrt bisherige Texte einschließlich des PROD-2.22.3-Historieneintrags und verwendet für ältere Versionen bei fehlender neutraler Fassung ausschließlich einen Versionshinweis.
- Manifestfelder `versionName`, `versionCode`, Kanal, Paket, SHA-256 und Veröffentlichungsdatum an das endgültige signierte Artefakt binden. Für ältere Updater, die nur `releaseNotes` rendern, dort **ausschließlich neutrale Texte** ablegen. Neue Updater wählen `neutralReleaseNotes` beziehungsweise `regularReleaseNotes` anhand des Diskretionszustands. Ohne verwendbare neutrale Fassung erscheint nur ein Versionshinweis. Der PROD-Updater 22203 kann die neuen Felder noch nicht unterscheiden.
- Vor Freigabe beide Rollen, Aktualitätskarte, Historie, nativen Einstellungsbereich und späte Manifestantwort beim Moduswechsel prüfen. Bestehende Versionsplakette und rollenbezogene Auf-/Zuklapp-Präferenz erhalten. Eine separate News-Lesebestätigung oder News-Push-Ausgabe ist im geprüften Stand nicht vorhanden. Auch bei einer späteren Benachrichtigung nur neutrale Vorschautexte senden.
