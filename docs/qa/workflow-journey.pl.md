---
source_sha: "bd1afde57de6"
---

# Weryfikacja ścieżki workflow { #workflow-journey-verification }

Test w lokalnej przeglądarce zaczyna się w katalogu. Tworzy prywatny workflow z wyzwalaczem Manual i krokiem Output. Dodaje krok z portu wyzwalacza, sprawdza połączenie po ponownym wczytaniu, publikuje szkic i uruchamia opublikowaną wersję. Zapisany wynik ma zawierać tekst wpisany w kroku. Archiwizowany i usuwany jest wyłącznie workflow testowy.

| Ścieżka | Zaobserwowany problem i zmiana | Sprawdzenie regresji |
| --- | --- | --- |
| Czat → nowa rozmowa | Bez domyślnego agenta w nowej rozmowie mógł pozostać wybór jednorazowego workflow. Otwarcie nowej lub innej rozmowy go czyści. | Nowe pole wiadomości bez wybranego workflow. Karta dostępnego agenta otwiera rozmowę z nim. |
| Skrzynka → zatwierdzenia projektu | Zatwierdzenia projektu były na stronie głównej, a pozostałe decyzje w skrzynce. Skrzynka prowadzi do sekcji projektowej, jeśli członek może czytać projekty. | Link prowadzi do oczekujących zatwierdzeń. Osoba bez dostępu do projektów nie widzi linku. |
| Opublikowany wyzwalacz tabeli → otwórz tabelę | Panel odczytywał tabelę ze szkicu. Teraz używa tabeli wyzwalacza z grafu opublikowanej wersji. | Przy innej tabeli w szkicu panel nadal prowadzi do tabeli opublikowanej. |
| Edytor → Usuń → Cofnij | Biblioteka grafu zapisywała usunięcie krawędzi i węzła oddzielnie. Historia mogła również połączyć szybkie dodanie i usunięcie kroku. Skrót używa jednej transakcji z osobnym wpisem historii. | Dodaj połączony krok i od razu go usuń. Jedno cofnięcie przywraca krok i jego połączenie przed publikacją. |
| Krok wiedzy → źródło | Wczytywanie i błąd wyglądały jak pusty katalog. Panel pokazuje osobne stany. | Ponów wczytuje listę, a wybrana baza otwiera się w nowej karcie z zachowaniem szkicu. |
