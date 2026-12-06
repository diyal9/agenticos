---
source_sha: "bd1afde57de6"
---

# Prüfung des Workflow-Ablaufs { #workflow-journey-verification }

Der Test im lokalen Browser beginnt im Katalog. Er legt einen privaten Workflow mit dem Trigger Manual und einem Output-Schritt an. Der Schritt wird am Trigger-Port ergänzt. Nach dem Neuladen wird die Verbindung geprüft, danach der Entwurf veröffentlicht und die veröffentlichte Version gestartet. Die gespeicherte Ausgabe muss dem im Schritt eingegebenen Text entsprechen. Nur der Test-Workflow wird archiviert und gelöscht.

| Weg | Beobachteter Fehler und Änderung | Regressionsprüfung |
| --- | --- | --- |
| Chat → neue Unterhaltung | Ohne Standardagent konnte ein einmalig ausgewählter Workflow in die nächste Unterhaltung übernommen werden. Das Öffnen einer neuen oder anderen Unterhaltung setzt diese Auswahl zurück. | Der neue Eingabebereich hat kein Workflow-Ziel. Die Karte eines ausführbaren Agenten startet eine Unterhaltung mit ihm. |
| Posteingang → Projektfreigaben | Projektfreigaben standen auf der Startseite und andere Entscheidungen im Posteingang. Der Posteingang verlinkt bei Projekt-Lesezugriff direkt zum Projektbereich. | Der Link führt zu ausstehenden Freigaben. Ohne Projektzugriff wird er ausgeblendet. |
| Veröffentlichter Tabellentrigger → Tabelle öffnen | Das Panel las die Tabelle aus dem Entwurf. Es verwendet jetzt den jeweiligen Trigger im veröffentlichten Graphen. | Auch wenn der Entwurf eine andere Tabelle nennt, führt der Link weiterhin zur veröffentlichten Tabelle. |
| Editor → Löschen → Rückgängig | Die Graphbibliothek behandelte Kanten- und Knotenlöschung getrennt. Der Verlauf konnte schnelles Hinzufügen und Löschen zusammenfassen. Der Tastendruck schreibt eine Löschtransaktion als eigenen Verlaufseintrag. | Füge einen verbundenen Schritt hinzu und lösche ihn sofort. Einmaliges Rückgängigmachen stellt Knoten und Verbindung vor der Veröffentlichung wieder her. |
| Wissensschritt → Quelle wählen | Beim Laden und bei Fehlern erschien der leere Katalog. Das Auswahlfeld unterscheidet die Zustände. | Erneut versuchen lädt die Liste. Eine gewählte Wissensbasis öffnet in einem neuen Tab, während der Entwurf erhalten bleibt. |
