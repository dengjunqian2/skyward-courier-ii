// Skyward Courier II — make.fun entry point (Node 22, standard library only).
//
// The game itself is the static site under game/ (game/index.html plus ES modules,
// no dependencies, no network). This program hands it in: it copies game/ and
// screenshots/ beside this file into the output directory and writes dossier.json,
// the summary the judge reads, using the vendored make.fun library in vendor/.
//
// Outside the grader container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
// The dossier text is capped at 163,840 bytes and repeated runs are byte-identical.

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, type DossierCaps } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

mkdirSync(out, { recursive: true });
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
if (existsSync(join(here, 'screenshots'))) {
  cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
}

// Caps mirror the competition's scorer limits: dossier text, screenshot count/size,
// and the game tree's file count / total bytes / path length.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

try {
  writeFileSync(join(out, 'dossier.json'), buildDossier(out, caps));
  console.log('dossier.json written to ' + out);
} catch (err) {
  if (err instanceof DossierError) {
    console.error('main.ts: buildDossier refused this entry: ' + err.message);
    process.exitCode = 1;
  } else {
    throw err;
  }
}
