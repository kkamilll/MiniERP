// Awaryjny reset hasła administratora (wymaga dostępu do serwera).
// Użycie: npm run reset-admin [login]
import { migrate, q } from '../src/db.js';
import { generatePassword, hashPassword } from '../src/security.js';

migrate();
const username = process.argv[2] || 'admin';
const user = q.get('SELECT id FROM users WHERE username = ?', username);
const password = generatePassword();
const hash = await hashPassword(password);

if (user) {
  q.run("UPDATE users SET password_hash = ?, must_change_password = 1, failed_attempts = 0, locked_until = NULL, active = 1, role = 'admin', totp_secret = NULL, totp_pending = NULL, totp_enabled = 0, totp_last_step = 0, recovery_codes = NULL WHERE id = ?", hash, user.id);
  q.run('DELETE FROM sessions WHERE user_id = ?', user.id);
} else {
  q.run("INSERT INTO users (username, full_name, password_hash, role, must_change_password) VALUES (?, 'Administrator', ?, 'admin', 1)", username, hash);
}
q.run("INSERT INTO audit_log (username, action, entity, details) VALUES (?, 'reset_password', 'user', 'reset z linii poleceń')", username);
console.log(`Login: ${username}\nNowe hasło tymczasowe: ${password}\n(zmiana wymagana przy logowaniu; logowanie dwuetapowe zostało wyłączone – włącz je ponownie w profilu)`);
