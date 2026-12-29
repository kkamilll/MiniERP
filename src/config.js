import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const env = process.env;
const int = (v, d) => {
  const n = parseInt(v ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : d;
};

export const config = {
  port: int(env.PORT, 3000),
  // Domyślnie nasłuchujemy tylko lokalnie. Ustaw HOST=0.0.0.0, aby udostępnić w sieci LAN.
  host: env.HOST || '127.0.0.1',
  dbFile: env.DB_FILE ? path.resolve(env.DB_FILE) : path.join(ROOT, 'data', 'erp.db'),
  publicDir: path.join(ROOT, 'public'),
  // Ustaw COOKIE_SECURE=true, gdy aplikacja działa za HTTPS (zalecane w produkcji).
  cookieSecure: env.COOKIE_SECURE === 'true',
  // Liczba zaufanych reverse proxy przed aplikacją (true = 1). Ustaw tylko, gdy proxy naprawdę tam stoi.
  trustProxy: env.TRUST_PROXY === 'true' ? 1 : int(env.TRUST_PROXY, 0),
  sessionIdleMinutes: int(env.SESSION_IDLE_MINUTES, 30),
  sessionMaxHours: int(env.SESSION_MAX_HOURS, 10),
  maxBodyBytes: 1024 * 1024,
  login: {
    maxPerIpWindow: 20,
    ipWindowMs: 15 * 60 * 1000,
    maxFailedPerUser: 5,
    lockMinutes: 15,
  },
  apiRateLimitPerMinute: 1200,
  // Automatyczna codzienna kopia bazy (BACKUP_KEEP=0 wyłącza)
  backupDir: env.BACKUP_DIR ? path.resolve(env.BACKUP_DIR) : null,
  // Katalog załączników (skany dokumentów); domyślnie obok bazy: data/attachments
  attachDir: env.ATTACH_DIR ? path.resolve(env.ATTACH_DIR) : null,
  // Adres API białej listy VAT Ministerstwa Finansów (zmiana tylko do testów)
  vatWhitelistUrl: env.VAT_WHITELIST_URL || 'https://wl-api.mf.gov.pl',
  backupKeep: env.BACKUP_KEEP === '0' ? 0 : int(env.BACKUP_KEEP, 14),
  // Dozwolone nazwy hosta w nagłówku Host (ochrona przed DNS rebinding). Przy nasłuchu lokalnym
  // domyślnie tylko localhost; przy udostępnieniu w sieci ustaw np. ALLOWED_HOSTS=192.168.1.10,erp.firma.pl
  allowedHosts: env.ALLOWED_HOSTS
    ? env.ALLOWED_HOSTS.split(',').map((h) => h.trim().toLowerCase()).filter(Boolean)
    : ['127.0.0.1', 'localhost', '::1'].includes(env.HOST || '127.0.0.1') ? ['localhost', '127.0.0.1', '[::1]'] : null,
};
