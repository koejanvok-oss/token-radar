// Token Launch Radar entry 3 (Node 22, standard library only).
//
// Reads the sealed snapshot at /input/snapshot.json (or --input <file|dir>), fits the comps
// model in lib/model.ts on the snapshot's tokened protocols, scores every rankable pre-token
// protocol, writes /output/board.json and /output/data.js, copies dashboard/ and
// screenshots/ to /output, and writes /output/dossier.json last with buildDossier.
//
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, fitModel, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const model = fitModel(snapshot);
const { board, radar } = buildRadar(snapshot, model);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));

function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

const dashFiles = copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));

// Local gate self-checks, mirroring the scorer's dashboard and screenshot rows: the page
// must carry no external URL in an attribute, style body, or import specifier, and every
// screenshot must fit the size and dimension caps. Failing here is better than failing
// at the gate.
for (const name of dashFiles) {
  if (!/\.(html|css|js)$/.test(name)) continue;
  const text = readFileSync(join(here, 'dashboard', name), 'utf8');
  if (/(?:href|src|action|poster|data|background|cite|longdesc|usemap|profile|manifest|xmlns)\s*=\s*["']\s*https?:\/\//i.test(text)) {
    process.stderr.write(`token radar: dashboard/${name} carries an external URL in an attribute\n`);
    process.exit(1);
  }
  if (/(?:url\(\s*["']?|@import\s+["']|from\s+["']|import\s*\(\s*["']|require\s*\(\s*["'])\s*https?:\/\//i.test(text)) {
    process.stderr.write(`token radar: dashboard/${name} carries an external URL in a style or import\n`);
    process.exit(1);
  }
}
for (const name of shots) {
  const bytes = readFileSync(join(here, 'screenshots', name));
  if (bytes.length > SCREENSHOT_CAPS.max_bytes) {
    process.stderr.write(`token radar: screenshots/${name} is ${bytes.length} bytes, over the ${SCREENSHOT_CAPS.max_bytes} cap\n`);
    process.exit(1);
  }
  if (name.endsWith('.png') && bytes.length > 24) {
    const w = bytes.readUInt32BE(16);
    const h = bytes.readUInt32BE(20);
    if (Math.max(w, h) > 1440 || Math.min(w, h) < 800) {
      process.stderr.write(`token radar: screenshots/${name} is ${w}x${h}, outside the dimension caps\n`);
      process.exit(1);
    }
  }
}
if (shots.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} images: hand in 3, the board, a detail view and a filtered view\n`);
  process.exit(1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
    process.exit(1);
  }
}

writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));

process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored (${radar.early_size} outside the watchlist, ${radar.live_size} live set aside)\n` +
    `token radar: model on ${model.comps} comps: R2 ${model.r2.toFixed(3)}, held-out median log err ${model.heldOut.toFixed(3)}, walk-forward ${model.walkForward.toFixed(3)}\n` +
    `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')}, ${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')}\n`,
);
