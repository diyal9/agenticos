---
source_sha: "6d714b90706e"
---

# Panel kroku na niskim ekranie telefonu { #node-workspace-on-short-phone-viewports }

2026-12-11. Zakres: wyłącznie interfejs edytora kroku; bez zmian wykonania.

Niezmiennik: przy 390×700 rozwinięcie metadanych uruchomienia musi pozostawić przewijany wynik oraz przyciski poprawy i ponownego testu w widocznym obszarze.

Dowód z przeglądarki dla 4eafb9ba9: panel wewnątrz płótna zaczynał się na y292 i miał tylko 391 px wysokości. Metadane zajmowały 173,5 px; wynik miał 32 px, a stopka kończyła się na y740 poza ekranem wysokości 700 px. Zdarzenia i stan działały prawidłowo: szczegóły otwierały się dla tego samego uruchomienia. Przyczyną było pozycjonowanie absolutne w niskim płótnie, nie odpytywanie ani wykonanie.

Poprawka: poniżej istniejącego średniego progu szerokości ten sam zamontowany panel ma stałe położenie z marginesem. Na komputerze nadal jest przy płótnie. Zamknięcie przywraca płótno. Nie powstaje drugi edytor, stan wejścia, hook wykonania ani sesja. Pozostają istniejące tokeny i kontrolki produktu. Sprawdzenie obejmuje 390×700, rozwinięte metadane, przewijanie wyniku, to samo wejście i wynik po rozwinięciu i odświeżeniu oraz brak automatycznych uruchomień. API i worker zachowują niezmienny obraz daily82cf.

Dowody ponownego testu są zapisane przy końcowym, niezmiennym kandydacie w izolowanym raporcie node-editor-debug-polish. Szeroka refaktoryzacja nie jest potrzebna: źródłem problemu jest jedno responsywne ograniczenie położenia.

Późniejszy przegląd paska skryptu wykazał na telefonie przyciski 32 px z odstępem tylko 2 px. Powiększone obszary dotyku mogły się nakładać, dlatego pasek ma rzeczywiste przyciski 44 px na telefonie i przy wskaźniku dotykowym. Przygotowanie testu pozostaje na początku stopki, z dala od domyślnego rogu pływającego asystenta. Ponowny test sprawdza obliczone wymiary i rzeczywiste kliknięcia. Globalne kontrolki i obsługa wykonania nie zmieniły się.
