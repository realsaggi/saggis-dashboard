// Verschlüsselt daten.json -> daten.enc.js (AES-256-GCM, Schlüssel aus dem Passwort per PBKDF2-SHA256).
// Aufruf (macht dashboard_daten.py): node verschluesseln.mjs "Passwort"
import { readFileSync, writeFileSync } from 'node:fs';
import { randomBytes, pbkdf2Sync, createCipheriv } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const hier = dirname(fileURLToPath(import.meta.url));
const pw = process.argv[2];
if (!pw) { console.error('Bitte Passwort angeben'); process.exit(1); }
const json = readFileSync(join(hier, 'daten.json'), 'utf8');
// Salz bleibt fest (Datei .salz), damit das Gerät den abgeleiteten Schlüssel merken kann; iv ist jedes Mal neu.
const salzDatei = join(hier, '.salz');
let salt;
try { salt = Buffer.from(readFileSync(salzDatei, 'utf8').trim(), 'base64'); } catch { salt = randomBytes(16); writeFileSync(salzDatei, salt.toString('base64')); }
const iter = 250000, iv = randomBytes(12);
const key = pbkdf2Sync(pw, salt, iter, 32, 'sha256');
const c = createCipheriv('aes-256-gcm', key, iv);
const data = Buffer.concat([c.update(json, 'utf8'), c.final(), c.getAuthTag()]);
const out = { iter, salt: salt.toString('base64'), iv: iv.toString('base64'), data: data.toString('base64') };
writeFileSync(join(hier, 'daten.enc.js'), 'window.DATEN_ENC = ' + JSON.stringify(out) + ';\n');
