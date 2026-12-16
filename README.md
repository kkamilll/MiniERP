# Mini ERP

Lekki, samodzielny system ERP dla małej firmy działający w przeglądarce.
**Zero zależności zewnętrznych** – wymaga wyłącznie Node.js (≥ 22.13) z wbudowanym SQLite (`node:sqlite`).

## Funkcje

- **Sprzedaż i zakupy:** kontrahenci (walidacja NIP + pobieranie z białej listy VAT MF), oferty (`OF`), zamówienia (`ZAM`), faktury VAT (`FV`), korekty (`KOR`), płatności częściowe, faktury cykliczne, wezwania do zapłaty.
- **Magazyn:** towary i usługi, stany minimalne, ruchy magazynowe, przyjęcia dostaw (`PZ`), inwentaryzacja (`INW`).
- **Finanse i raporty:** kasa (`KP`/`KW`), koszty z załącznikami (PDF/obrazy), import wyciągu bankowego, pulpit KPI, wiekowanie należności, marża, rejestry VAT (CSV).
- **Organizacja i administracja:** kalendarz terminów, tablica zadań kanban, wyszukiwarka globalna (`Ctrl+K`), role (`admin`, `manager`, `employee`), dziennik zdarzeń, automatyczne i szyfrowane kopie zapasowe.

## Uruchomienie lokalne

```bash
npm start
```

Przy pierwszym starcie serwer utworzy bazę w `data/erp.db` i wypisze w konsoli login `admin` oraz losowe hasło tymczasowe (zmiana wymuszona przy pierwszym logowaniu). Aplikacja działa pod `http://localhost:3000`.

Opcjonalne dane demonstracyjne (tylko na pustej bazie):

```bash
npm run demo
```

## Wdrożenie na hostingu (produkcja)

1. Uruchom aplikację za reverse proxy z HTTPS (np. Caddy, nginx, Cloudflare) lub na platformie PaaS z trwałym wolumenem na katalog `data/`.
2. Skonfiguruj zmienne środowiskowe (wzór w [`.env.example`](.env.example)):

```bash
HOST=0.0.0.0
PORT=3000
COOKIE_SECURE=true
TRUST_PROXY=true
ALLOWED_HOSTS=erp.twojafirma.pl
```

3. Endpoint monitoringu zdrowia aplikacji: `GET /healthz` (zwraca `200 {"ok":true}`).

> [!IMPORTANT]
> Nigdy nie wystawiaj aplikacji w publicznym internecie bez HTTPS (`COOKIE_SECURE=true`). Katalog `data/` oraz plik `.env` są w `.gitignore` – nie umieszczaj ich w repozytorium.

## Konfiguracja

| Zmienna | Domyślnie | Opis |
|---|---|---|
| `PORT` / `HOST` | `3000` / `127.0.0.1` | Port i interfejs nasłuchu (`0.0.0.0` na hostingu) |
| `COOKIE_SECURE` | `false` | Wymaga HTTPS, włącza `Secure`, HSTS i prefiks `__Host-` |
| `TRUST_PROXY` | `false` | Włącz tylko za zaufanym reverse proxy |
| `ALLOWED_HOSTS` | `localhost,127.0.0.1` | Dozwolone hosty w nagłówku `Host` (ochrona przed DNS rebinding) |
| `DB_FILE` | `data/erp.db` | Ścieżka do bazy SQLite |
| `BACKUP_DIR` / `BACKUP_KEEP` | `data/backups` / `14` | Katalog i liczba dziennych kopii (`0` wyłącza) |
| `ATTACH_DIR` | `data/attachments` | Katalog załączników (poza `public/`) |
| `SESSION_IDLE_MINUTES` / `SESSION_MAX_HOURS` | `30` / `10` | Limity czasu sesji |
| `ADMIN_PASSWORD` | losowe | Opcjonalne hasło startowe admina (tylko przy pierwszym starcie) |

## Bezpieczeństwo

- Hasła hashowane `scrypt` z solą, polityka siły hasła, wymuszona zmiana hasła tymczasowego, opcjonalne **2FA (TOTP + kody awaryjne)**.
- Blokada konta po 5 nieudanych próbach, rate limiting per IP i per endpoint, zarządzanie aktywnymi sesjami.
- Sesje w bazie jako hash SHA-256, ciasteczka `HttpOnly; SameSite=Strict` (+ `Secure` i `__Host-` przy HTTPS), ochrona CSRF + weryfikacja `Origin` / `Sec-Fetch-Site`.
- Ścisłe CSP (`script-src 'self'`), `X-Frame-Options: DENY`, `nosniff`, HSTS, ochrona przed DNS rebinding.
- Wyłącznie parametryzowane zapytania SQL, walidacja schematów wejściowych (brak mass-assignment), automatyczne escapowanie HTML (anty-XSS), walidacja plików po sygnaturze binarnej.

## Kopie zapasowe i awaryjny dostęp

- Codzienna kopia bazy zapisuje się w `data/backups/`. W panelu *Ustawienia firmy* można pobrać kopię zaszyfrowaną AES-256-GCM (`.erpbak`, baza + załączniki).
- Odszyfrowanie kopii `.erpbak`: `npm run decrypt-backup -- plik.erpbak`
- Reset hasła administratora (z dostępu do serwera): `npm run reset-admin`

## Testy

```bash
npm test
```
