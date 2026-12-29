# Mini ERP

System ERP dla małej firmy w przeglądarce: sprzedaż, zakupy, magazyn, finanse i zadania, bez zewnętrznych zależności.

![Pulpit](docs/screenshot.png)

## Funkcje

- **Sprzedaż i zakupy:** oferty, zamówienia, faktury VAT, korekty, faktury cykliczne, płatności częściowe, wezwania do zapłaty
- **Kontrahenci:** kontrola NIP i dane z białej listy VAT
- **Magazyn:** stany minimalne, ruchy, przyjęcia dostaw, inwentaryzacja
- **Finanse:** kasa, koszty z załącznikami, import wyciągu bankowego, należności, marża, rejestry VAT
- **Organizacja:** kalendarz, tablica zadań, wyszukiwarka (`Ctrl+K`), role, dziennik zdarzeń

## Uruchomienie

Wymaga Node.js 22.13 lub nowszego.

```bash
npm start    # http://localhost:3000
```

Przy pierwszym starcie w konsoli pojawi się login `admin` i losowe hasło tymczasowe.

| Komenda | Opis |
| --- | --- |
| `npm run demo` | Dane demonstracyjne, tylko na pustej bazie |
| `npm test` | Testy API |
| `npm run reset-admin` | Reset hasła administratora |
| `npm run decrypt-backup -- plik.erpbak` | Odszyfrowanie kopii zapasowej |

## Konfiguracja

Wzór: [`.env.example`](.env.example).

| Zmienna | Domyślnie | Opis |
| --- | --- | --- |
| `PORT`, `HOST` | `3000`, `127.0.0.1` | Port i adres nasłuchu |
| `COOKIE_SECURE` | `false` | `true` przy HTTPS: ciasteczko `Secure` i HSTS |
| `TRUST_PROXY` | `false` | `true` tylko za zaufanym reverse proxy |
| `ALLOWED_HOSTS` | `localhost,127.0.0.1` | Dozwolone adresy aplikacji |
| `DB_FILE` | `data/erp.db` | Plik bazy |
| `BACKUP_DIR`, `BACKUP_KEEP` | `data/backups`, `14` | Katalog i liczba dziennych kopii (`0` wyłącza) |
| `ATTACH_DIR` | `data/attachments` | Załączniki |
| `SESSION_IDLE_MINUTES`, `SESSION_MAX_HOURS` | `30`, `10` | Czas trwania sesji |
| `ADMIN_PASSWORD` | losowe | Hasło startowe administratora |

## Hosting

| | Gdzie | Baza | Co trzeba zrobić |
| --- | --- | --- | --- |
| **Teraz** | Na komputerze | SQLite | `npm start` |
| **Może być** | Własny serwer (VPS) | SQLite | Node.js, domena i HTTPS (Caddy) |
| **Może być** | Render, Railway, Fly.io | SQLite | podłączyć repozytorium i płatny trwały dysk |
| **Później** | Kilka serwerów | PostgreSQL, np. Neon lub Supabase | zmiany w kodzie zapytań do bazy |

Ustawienia na serwerze:

```bash
COOKIE_SECURE=true
TRUST_PROXY=true
ALLOWED_HOSTS=erp.twojafirma.pl
```

Stan aplikacji: `GET /healthz`. Nie wystawiaj jej do internetu bez HTTPS. W Ustawieniach firmy pobierzesz kopię zaszyfrowaną AES-256 (baza i załączniki).

Krok po kroku (VPS, Render, przeniesienie danych, kopie): [docs/hosting.md](docs/hosting.md). Plany: [TODO.md](TODO.md).

## Bezpieczeństwo

Hasła haszowane scryptem, opcjonalne logowanie dwuetapowe z kodami awaryjnymi, blokada po 5 błędnych próbach, sesje w bazie jako skróty, ochrona CSRF i przed DNS rebinding, ścisłe CSP, zapytania parametryzowane, sprawdzanie zawartości plików.

## Budowa

Node.js bez zewnętrznych bibliotek i wbudowane SQLite.

```
server.js   start serwera
src/        API i logika
public/     interfejs
scripts/    dane demo, kopie, reset hasła
tests/      testy API
```

## Autor

[Kamil](https://github.com/kkamilll)
