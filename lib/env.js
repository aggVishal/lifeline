// Loads KEY=value lines from the project's .env file into process.env (zero dependencies).
// Variables already set in the shell win over the file.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ENV_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.env');

export function parseEnv(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i < 1) continue;
    const key = line.slice(0, i).trim().replace(/^export\s+/, '');
    let val = line.slice(i + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
    out[key] = val;
  }
  return out;
}

if (fs.existsSync(ENV_FILE) && !process.env.LIFELINE_IGNORE_DOTENV) {
  for (const [k, v] of Object.entries(parseEnv(fs.readFileSync(ENV_FILE, 'utf8')))) {
    if (process.env[k] === undefined) process.env[k] = v;
  }
}
