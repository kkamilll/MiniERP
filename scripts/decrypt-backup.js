// Odszyfrowanie kopii zapasowej (.erpbak) pobranej z Ustawień firmy.
// Użycie: npm run decrypt-backup -- plik.erpbak [katalog_docelowy]
// Hasło zostanie zapytane w konsoli (albo podaj je w zmiennej BACKUP_PASSWORD).
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { decryptBackup } from '../src/backupcrypt.js';

const [file, outDirArg] = process.argv.slice(2);
if (!file) {
  console.log('Użycie: npm run decrypt-backup -- plik.erpbak [katalog_docelowy]');
  process.exit(1);
}

async function askPassword() {
  if (process.env.BACKUP_PASSWORD) return process.env.BACKUP_PASSWORD;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  // Nie pokazujemy wpisywanych znaków
  rl._writeToOutput = (s) => { if (!rl.stdoutMuted) rl.output.write(s); };
  return new Promise((resolve) => {
    rl.question('Hasło do kopii: ', (pw) => { rl.close(); process.stdout.write('\n'); resolve(pw); });
    rl.stdoutMuted = true;
  });
}

const outDir = path.resolve(outDirArg || `${path.basename(file, path.extname(file))}-odszyfrowana`);
try {
  const files = decryptBackup(fs.readFileSync(file), await askPassword());
  for (const f of files) {
    const target = path.resolve(outDir, f.name);
    if (!target.startsWith(outDir + path.sep)) throw new Error(`Nieprawidłowa ścieżka w kopii: ${f.name}`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, f.data);
  }
  console.log(`Odszyfrowano ${files.length} plik(ów) do: ${outDir}`);
  console.log('Aby przywrócić: zatrzymaj serwer, skopiuj minierp.db jako data/erp.db, a folder attachments do data/attachments.');
} catch (err) {
  console.error('Błąd:', err.message);
  process.exit(1);
}
