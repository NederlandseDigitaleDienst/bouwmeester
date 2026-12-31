#!/usr/bin/env node
// Export the plates of an nldd-org checkout as an import file for
// POST /api/orgplaten/import.
//
//   node backend/scripts/nldd_org_export.mjs <nldd-org-checkout> <out-dir>
//
// Writes two files to <out-dir>, which should be outside this repository:
// they hold the names from the plates.
//   import.json     {platen: [...], koppelingen: {}}
//   personen.json   every chip and team member: node id, label, plates.
//                   For reference only: link names to people afterwards in
//                   Beheer > Kringen > Namen koppelen.
//
// The script reads the builder V() and the ABD id set from
// src/renderer.html, runs the version files in a sandbox, turns each custom
// edge function into a path template and marks plates listed in
// versies/frozen.txt as frozen when their hash still matches. Each plate
// carries its git history (every commit to its file, with the commit message)
// as `geschiedenis`, which the import keeps as earlier versions.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const [, , bron, uit] = process.argv;
if (!bron || !uit) {
  console.error('gebruik: node nldd_org_export.mjs <nldd-org-checkout> <uitvoermap>');
  process.exit(2);
}

const renderer = readFileSync(path.join(bron, 'src/renderer.html'), 'utf8');

function extractFunction(src, name) {
  const start = src.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`function ${name} not found in renderer.html`);
  // The builder ends at the first closing brace at column 0 after its start.
  const end = src.indexOf('\n}\n', start);
  return src.slice(start, end + 2);
}

function abdSet(rendererText) {
  const m = rendererText.match(/const ABD\s*=\s*new Set\((\[[^\]]*\])\)/);
  return new Set(m ? JSON.parse(m[1]) : []);
}

/** Run one version file against a renderer's builder; returns the V() result. */
function evalVersie(rendererText, versieText, file) {
  const sandbox = { VERSIONS: [] };
  vm.createContext(sandbox);
  vm.runInContext(extractFunction(rendererText, 'V'), sandbox);
  vm.runInContext(versieText, sandbox, { filename: file });
  if (sandbox.VERSIONS.length !== 1) throw new Error(`${file}: expected exactly one V() call`);
  return sandbox.VERSIONS[0];
}

const git = (...args) => execFileSync('git', ['-C', bron, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });

// Same ordering as the nldd-org build: dated versions first, then scenarios.
const versieDir = path.join(bron, 'versies');
const files = readdirSync(versieDir)
  .filter((f) => f.endsWith('.js'))
  .sort((a, b) => {
    const sa = a.startsWith('straks');
    const sb = b.startsWith('straks');
    return sa === sb ? a.localeCompare(b) : sa ? 1 : -1;
  });

const frozen = new Map();
try {
  for (const line of readFileSync(path.join(versieDir, 'frozen.txt'), 'utf8').split('\n')) {
    const [hash, file] = line.trim().split(/\s+/);
    if (hash && file) frozen.set(file, hash);
  }
} catch {
  // no frozen.txt: nothing is frozen
}

const sha256 = (text) => createHash('sha256').update(text).digest('hex');

/** `(A,B)=>\`M${A.x+A.w},${A.y}\`` -> `M{A.x+A.w},{A.y}` */
function pathTemplate(fn) {
  const src = String(fn);
  const m = src.match(/`([^`]*)`/);
  if (!m) throw new Error(`custom edge without a template literal: ${src}`);
  return m[1].replace(/\$\{/g, '{');
}

function peildatum(id) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(id)) return id;
  if (/^\d{4}-\d{2}$/.test(id)) return `${id}-01`;
  return null;
}

const strip = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined));

/** A V() result in the shape of the import: texts and layout. */
function inhoud(ver, abd, personen) {
  const nodes = ver.nodes.map((n) => {
    const out = strip({ ...n, dash: n.dash || undefined, dashed: n.dashed || undefined });
    if (abd.has(n.id)) out.abd = true;
    if (personen && (n.kind === 'chip' || n.kind === 'mini')) {
      const p = personen.get(n.id) ?? { node_id: n.id, label: n.label, kind: n.kind, platen: [] };
      p.platen.push(ver.id);
      personen.set(n.id, p);
    }
    return out;
  });
  const edges = ver.edges.map((e) =>
    strip({
      from: e.from,
      to: e.to,
      kind: e.kind,
      label: e.label,
      path: e.custom ? pathTemplate(e.custom) : undefined,
    }),
  );
  return strip({
    nav: ver.nav,
    titel: ver.t,
    bijschrift: ver.p ?? '',
    bijschrift_abd: ver.pa,
    viewbox_hoogte: ver.vb,
    layout: { nodes, edges },
  });
}

/**
 * Every earlier state of a version file, oldest first, from git: each commit
 * that touched it (by author date: a rebase gives commits one commit date),
 * run against the renderer of that same commit. The commit message becomes
 * the note. A commit that no longer runs is skipped.
 */
function geschiedenis(file) {
  const rel = `versies/${file}`;
  const log = git('log', '--reverse', '--format=%H%x09%aI%x09%s', '--', rel).trim();
  if (!log) return { items: [], overgeslagen: 0 };
  const items = [];
  let overgeslagen = 0;
  for (const line of log.split('\n')) {
    const [hash, datum, ...rest] = line.split('\t');
    try {
      const rendererText = git('show', `${hash}:src/renderer.html`);
      const ver = evalVersie(rendererText, git('show', `${hash}:${rel}`), file);
      items.push({ datum, notitie: rest.join('\t'), ...inhoud(ver, abdSet(rendererText)) });
    } catch {
      overgeslagen += 1;
    }
  }
  // The last commit is the current state: kept too, so the plate's newest
  // version carries the message that made it.
  return { items, overgeslagen };
}

const platen = [];
const personen = new Map();
const abd = abdSet(renderer);
let historie = 0;
let mislukt = 0;

files.forEach((file, volgorde) => {
  const text = readFileSync(path.join(versieDir, file), 'utf8');
  const ver = evalVersie(renderer, text, file);
  const { items, overgeslagen } = geschiedenis(file);
  historie += items.length;
  mislukt += overgeslagen;
  const scenario = ver.tag === 'voorstel';
  platen.push(
    strip({
      slug: ver.id.toLowerCase(),
      soort: scenario ? 'scenario' : 'gedateerd',
      peildatum: scenario ? undefined : peildatum(ver.id),
      volgorde,
      ...inhoud(ver, abd, personen),
      bevroren: frozen.get(file) === sha256(text),
      geschiedenis: items,
    }),
  );
});

mkdirSync(uit, { recursive: true });
writeFileSync(path.join(uit, 'import.json'), JSON.stringify({ platen, koppelingen: {} }, null, 2));
writeFileSync(path.join(uit, 'personen.json'), JSON.stringify([...personen.values()], null, 2));
console.log(
  `${platen.length} platen (${platen.filter((p) => p.bevroren).length} bevroren), ` +
    `${historie} versies uit git${mislukt ? ` (${mislukt} commits niet te lezen)` : ''}, ` +
    `${personen.size} personen, naar ${uit}`,
);
