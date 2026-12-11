---
source_sha: "332a55522f67"
---

# Regresja stanu początkowego przy przywracaniu pozycji edytora — 2026-12-11 { #editor-position-recovery-initial-state-regression-2026-12-11 }

## Weryfikacja wskaźnika obszaru roboczego — 2026-12-12 { #workspace-indicator-verification }

Pierwszy zrzut izolowanego odbioru data-loop v4 uchwycił podkreślenie karty między wejściem/wyjściem a debugowaniem, gdy podzielony obszar kodu i debugowania był już widoczny. Była to klatka przejścia, nie dowód trwałej niezgodności wyboru. W kolejnych klatkach animacji odczytano `aria-selected`, obliczoną transformację i szerokość wskaźnika oraz granice aktywnej karty: wejście/wyjście i debugowanie wyrównały się po około 233 i 243 ms. Końcowy zrzut wykonano po trzech zgodnych klatkach z rzędu. Ta kontrola tylko do odczytu nie uruchomiła żadnego runu. Obraz przejścia i zapis klatek zachowano oddzielnie od obrazu ustabilizowanego.

Niezmiennik wymaga zbieżności wskaźnika do wybranej karty i zgodności wyboru z widocznym panelem. Zadany czas przejścia ani natychmiastowy zrzut nie dowodzą poprawności. Istniejące okno nowości zablokowało pierwszą próbę; zamknięcie go prawdziwym przyciskiem poprawiło przygotowanie testu bez zmiany produktu. Nie było potrzeby refaktoryzacji między modułami ani zmiany wykonywania.

## Zaobserwowana regresja { #observed-regression }

Pierwszy pełny przebieg CI dla przywracania pozycji edytora wykazał dziesięć błędów w istniejących testach workflow-node, canvas-note, canvas-toolbar i workflow-canvas. Zamontowanie płótna usuwało zaznaczony już węzeł lub grupę połączeń, zakres pętli oraz powiązane uchwyty zmiany rozmiaru. Ukierunkowane testy samego edytora przeszły, ale nie obejmowały otwarcia płótna z jawnym stanem nawigacji.

## Niezmiennik i przyczyna { #invariant-and-cause }

Działanie użytkownika lub jawny stan nawigacji ma pierwszeństwo przed zapamiętanymi współrzędnymi widoku. Pierwsza implementacja podczas przywracania zawsze zapisywała selection, scopePath i editingNodeId, również gdy pamięć przeglądarki była pusta, zawierała pozycję zamkniętego panelu lub wskazywała usunięty węzeł. Łańcuch zdarzeń: montowanie → efekt przywracania → reset globalnego zaznaczenia lub zakresu edytora → brak obramowania zaznaczenia, działań lub płótna pętli. To błąd stanu widoku edytora; nie dotyczy wykonania ani zachowania backendu.

## Wąska poprawka { #narrow-repair }

Przywracaj prawidłowy zapamiętany węzeł tylko w edytorze bez wcześniejszego stanu: bez zaznaczonych węzłów lub połączeń, rozwiniętego węzła, ścieżki zakresu ani celu odsłonięcia. Gdy nie ma użytecznej pamięci, pozostaw jawny stan magazynu bez zmian; zapis nieistniejącego węzła zamień na zamknięty panel. Zachowaj podgląd runu tylko do odczytu. Już zamontowany edytor nadal czyści widok poprzedniego konta lub organizacji po zmianie uprawnień. Nie zmieniaj oczekiwań istniejących testów płótna ani mechanizmu wykonania.

## Weryfikacja { #verification }

Zakres ukierunkowanej regresji: cztery oryginalne pliki testów płótna, nowe testy hooka dotyczące jawnego zaznaczenia, zaznaczenia połączeń, zakresu pętli, celu odsłonięcia i rozwiniętego podglądu oraz istniejące zestawy testów debugera węzła i szybkiego edytora. Osoba prowadząca zapisuje wyniki w logach artefaktów przekazania. Przeglądarkowe UAT nowego źródła pozostaje oczekujące do dostarczenia dokładnie wskazanej kompilacji; UAT wcześniejszego źródła nie może stanowić akceptacji tego źródła.

Wyniki ukierunkowanych testów poprawionej implementacji: oryginalne przypadki workflow-node i canvas-note przeszły; 56 przypadków canvas-toolbar/workflow-canvas przeszło; zestawy debugera węzła i szybkiego edytora przeszły; ostatnia partia hooka przeszła wszystkie 19 przypadków. Pokrycie hooka wynosi 100% instrukcji, funkcji i linii oraz 98,30% gałęzi. ESLint zmienionego hooka przeszedł. Wcześniej nieudana nowa fixture ponownego montowania zachowywała jawne zaznaczenie w magazynie; poprawiono ją tak, aby wykonywała store.load/seedGraph i modelowała rzeczywiste przeładowanie przeglądarki, bez zmiany istniejącego oczekiwania płótna. Akceptacja przeglądarkowa nowego źródła pozostaje oczekująca.
