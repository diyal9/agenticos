---
source_sha: "4acfa33d0586"
---

# Regression des Anfangszustands bei der Wiederherstellung der Editorposition — 2026-12-11 { #editor-position-recovery-initial-state-regression-2026-12-11 }

## Beobachtete Regression { #observed-regression }

Der erste vollständige CI-Lauf für die Wiederherstellung der Editorposition fand zehn Fehler in den vorhandenen Tests workflow-node, canvas-note, canvas-toolbar und workflow-canvas. Beim Einhängen der Zeichenfläche wurden ein bereits ausgewählter Knoten oder eine Kantengruppe, ein Schleifenbereich und die zugehörigen Größenänderungsgriffe gelöscht. Die gezielten Tests des Editors waren erfolgreich, erfassten aber keine Zeichenfläche mit einem expliziten Navigationszustand beim Öffnen.

## Invariante und Ursache { #invariant-and-cause }

Benutzeraktionen und explizite Navigationszustände haben Vorrang vor gespeicherten Ansichtskoordinaten. Die erste Implementierung schrieb bei der Wiederherstellung immer selection, scopePath und editingNodeId, auch wenn der Browserspeicher leer war, einen geschlossenen Zustand enthielt oder auf einen gelöschten Knoten verwies. Die Ereigniskette lautete: Einhängen → Wiederherstellungseffekt → globale Auswahl oder Bereich des Editors zurücksetzen → Auswahlrahmen, Aktionen oder Schleifenansicht fehlen. Dies ist ein Fehler des Editoransichtszustands; Ausführung und Backend-Verhalten sind nicht betroffen.

## Begrenzte Korrektur { #narrow-repair }

Ein gültiger gespeicherter Knoten wird nur in einem unberührten Editor angewendet: ohne ausgewählte Knoten oder Kanten, aufgeklappten Knoten, Bereichspfad oder anzuzeigendes Ziel. Ohne nutzbaren gespeicherten Zustand bleibt der explizite Store-Zustand unverändert; die Erinnerung an einen nicht mehr vorhandenen Knoten wird geschlossen. Die schreibgeschützte Run-Ansicht bleibt erhalten. Ein bereits eingehängter Editor löscht bei einem Autoritätswechsel weiterhin die Ansicht des vorherigen Kontos oder Mandanten. Weder die Erwartungen vorhandener Zeichenflächentests noch der Ausführungsmechanismus werden geändert.

## Überprüfung { #verification }

Der gezielte Regressionsumfang umfasst die vier ursprünglichen Zeichenflächen-Testdateien, neue Hook-Tests für explizite Auswahl, Kantenauswahl, Schleifenbereich, anzuzeigendes Ziel und aufgeklappte Ansicht sowie die vorhandenen Tests für Knoten-Debugger und Schnelleditor. Die verantwortliche Leitung hält die Ergebnisse in den Übergabe-Artefaktprotokollen fest. Browser-UAT des neuen Quellstands bleibt ausstehend, bis ein exakt zugeordneter Build vorliegt; UAT eines früheren Quellstands darf nicht als Abnahme dieses Quellstands gelten.

Gezielte Ergebnisse der korrigierten Implementierung: Die ursprünglichen Fälle von workflow-node und canvas-note bestanden; 56 Fälle von canvas-toolbar/workflow-canvas bestanden; die Tests von Knoten-Debugger und Schnelleditor bestanden; der abschließende Hook-Testlauf bestand alle 19 Fälle. Die Hook-Abdeckung beträgt 100% der Anweisungen, Funktionen und Zeilen sowie 98,30% der Zweige. ESLint für den geänderten Hook war erfolgreich. Die zuvor fehlgeschlagene neue Remount-Fixture behielt eine explizite Store-Auswahl bei. Sie wurde korrigiert, um mit store.load/seedGraph ein tatsächliches Neuladen des Browsers zu modellieren, ohne eine vorhandene Zeichenflächen-Erwartung zu ändern. Die Browser-Abnahme des neuen Quellstands bleibt ausstehend.
