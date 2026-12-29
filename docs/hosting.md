# Hosting

Demo działa na GitHub Pages. Do prawdziwej pracy aplikacja potrzebuje komputera lub serwera z Node.js 22.13 lub nowszym i trwałym dyskiem.

## Porównanie

| | GitHub Pages (demo) | Na komputerze | Własny serwer (VPS) | Render, Railway, Fly.io | Później: kilka serwerów |
| --- | --- | --- | --- | --- | --- |
| Baza | SQLite w przeglądarce | SQLite | SQLite | SQLite na płatnym trwałym dysku | PostgreSQL, np. Neon lub Supabase |
| Gdzie są dane | w pamięci karty, znikają po odświeżeniu | `data/erp.db`, załączniki w `data/attachments/` | ścieżka w `DB_FILE`, załączniki obok | dysk podłączony do usługi | w usłudze bazodanowej |
| HTTPS | jest | niepotrzebny | Caddy | jest | jest |
| Zmiany w kodzie | nie | nie | nie | nie | tak: `src/db.js` i zapytania w `src/api/` |

SQLite to jeden plik obsługiwany przez samą aplikację, więc nie trzeba instalować ani opłacać serwera bazy. Wystarcza, dopóki aplikacja działa w jednej kopii.

## Demo: GitHub Pages

1. W repozytorium: Settings, Pages, Source: **GitHub Actions** (raz).
2. Każde wypchnięcie na `main` uruchamia testy, a potem publikuje demo.

Podgląd na komputerze: `npm ci && npm run build-demo`, a potem dowolny serwer plików w katalogu `dist/`. Demo nie służy do pracy: nie zapisuje danych i ma jawne hasło.

## Opcja A: własny serwer (VPS)

1. Pobierz kod i utwórz konfigurację:

```bash
sudo useradd --system minierp
sudo git clone https://github.com/kkamilll/miniERP.git /opt/minierp
cd /opt/minierp
sudo cp .env.example .env
sudo chmod 600 .env
sudo mkdir -p data
sudo chown -R minierp: data
```

2. W `.env` zmień:

```bash
HOST=127.0.0.1
COOKIE_SECURE=true
TRUST_PROXY=true
ALLOWED_HOSTS=erp.twojafirma.pl
```

`npm start` nie czyta pliku `.env`. Wczytuje go usługa z kolejnego kroku, a ręcznie `node --env-file=.env server.js`.

3. Utwórz `/etc/systemd/system/minierp.service`, żeby aplikacja startowała razem z serwerem:

```ini
[Unit]
Description=Mini ERP
After=network.target

[Service]
User=minierp
WorkingDirectory=/opt/minierp
EnvironmentFile=/opt/minierp/.env
ExecStart=/usr/bin/env node server.js
Restart=always

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl enable --now minierp
sudo journalctl -u minierp    # login i hasło tymczasowe
```

4. HTTPS zapewni [Caddy](https://caddyserver.com/), który sam pobiera certyfikat. W `Caddyfile`:

```
erp.twojafirma.pl {
  reverse_proxy 127.0.0.1:3000
}
```

## Opcja B: Render, Railway lub Fly.io

1. Utwórz usługę Node.js: budowanie `npm install`, start `npm start`.
2. Podłącz trwały dysk, np. pod `/var/data`. Bez niego baza zniknie po restarcie.
3. Ustaw zmienne w panelu:

```bash
HOST=0.0.0.0
COOKIE_SECURE=true
TRUST_PROXY=true
ALLOWED_HOSTS=adres-od-hostingu.example.com
DB_FILE=/var/data/erp.db
```

Kopie i załączniki trafią do katalogu obok bazy. Adres do sprawdzania stanu: `/healthz`. Hasło tymczasowe znajdziesz w logach.

Po zalogowaniu sprawdź swój adres IP w profilu na liście urządzeń. Jeśli to nie Twój adres, hosting ma więcej niż jedno proxy: ustaw `TRUST_PROXY=2`. Od tego zależy limit prób logowania.

## Po wdrożeniu

- Zaloguj się jako `admin`, zmień hasło i włącz logowanie dwuetapowe.
- Nie uruchamiaj `npm run demo` na serwerze.
- Uruchamiaj tylko jedną kopię aplikacji na tej samej bazie.

## Przeniesienie danych

Zatrzymaj aplikację na komputerze i na serwerze, skopiuj cały katalog `data/`, a potem uruchom ją na serwerze. Na VPS ponów `sudo chown -R minierp: data`.

## Kopie zapasowe

Codzienna kopia bazy trafia do `data/backups`, ale leży na tym samym dysku i **nie zawiera załączników**. Regularnie pobieraj zaszyfrowaną kopię z Ustawień firmy i trzymaj ją poza serwerem. Odszyfrujesz ją przez `npm run decrypt-backup -- plik.erpbak`.

## Gdy coś nie działa

| Objaw | Przyczyna |
| --- | --- |
| „Nieznany adres serwera” | Brak domeny w `ALLOWED_HOSTS` |
| Logowanie nie zostaje zapamiętane | `COOKIE_SECURE=true` bez HTTPS |
| Hosting nie widzi aplikacji | `HOST` inny niż `0.0.0.0` (opcja B) |
