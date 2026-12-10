---
source_sha: "6d714b90706e"
---

# Schrittbereich auf niedrigen Telefonbildschirmen { #node-workspace-on-short-phone-viewports }

2026-12-11. Umfang: nur die Oberfläche des Schritteditors; keine Änderung der Ausführung.

Invariante: Bei 390×700 müssen nach dem Aufklappen der Laufmetadaten ein scrollbar bleibendes Ergebnis und sichtbare Schaltflächen für Korrektur und erneuten Test vorhanden sein.

Browsernachweis auf 4eafb9ba9: Der Bereich im Canvas begann bei y292 und war nur 391 px hoch. Die Metadaten belegten 173,5 px; die Ergebnishöhe sank auf 32 px und die Fußzeile endete bei y740 außerhalb des 700 px hohen Bildschirms. Ereignisse und Zustand waren korrekt: Die Details öffneten sich für denselben Run. Ursache war die absolute Positionierung im niedrigen Canvas, nicht Polling oder Ausführung.

Korrektur: Unterhalb des bestehenden mittleren Breakpoints verwendet derselbe eingebundene Bereich eine feste Position mit Randabstand. Am Desktop bleibt er am Canvas angedockt. Schließen stellt das Canvas wieder her. Es entstehen kein zweiter Editor, Eingabezustand, Ausführungshook oder Sitzung. Vorhandene Produkttokens und Steuerelemente bleiben erhalten. Zu prüfen sind 390×700 mit geöffneten Metadaten, Ergebnis-Scrolling, dieselben Eingaben und Ergebnisse beim Vergrößern und Aktualisieren sowie keine automatischen Starts. API und Worker verwenden weiter das unveränderliche Image daily82cf.

Die Nachweise des erneuten Tests liegen beim endgültigen unveränderlichen Kandidaten im isolierten Abnahmebericht node-editor-debug-polish. Eine breite Umstrukturierung ist nicht erforderlich; der Fehler stammt aus einer einzelnen responsiven Positionsbeschränkung.

Die spätere Prüfung der Skriptleiste zeigte am Telefon 32 px große Schaltflächen mit nur 2 px Abstand. Ihre vergrößerten Touch-Flächen konnten sich überlagern; daher verwendet die Leiste auf Telefonen und bei groben Zeigern tatsächlich 44 px große Schaltflächen. Die Testvorbereitung bleibt am Anfang der Fußzeile, außerhalb der üblichen Ecke des schwebenden Assistenten. Der erneute Test prüft berechnete Abmessungen und echte Zeigeraktivierung. Globale Steuerelemente und Ausführungshandler bleiben unverändert.
