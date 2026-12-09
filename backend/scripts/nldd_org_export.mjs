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
//                   Fill koppelingen in import.json from it (node id ->
//                   Bouwmeester person id) before importing.
//
// The script reads the builder V() and the ABD id set from
// src/renderer.html, runs the version files in a sandbox, turns each custom
// edge function into a path template and marks plates listed in
// versies/frozen.txt as frozen when their hash still matches.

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

const builder = extractFunction(renderer, 'V');
const abdMatch = renderer.match(/const ABD\s*=\s*new Set\((\[[^\]]*\])\)/);
const abd = new Set(abdMatch ? JSON.parse(abdMatch[1]) : []);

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

const sandbox = { VERSIONS: [] };
vm.createContext(sandbox);
vm.runInContext(builder, sandbox);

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

const platen = [];
const personen = new Map();

files.forEach((file, volgorde) => {
  const text = readFileSync(path.join(versieDir, file), 'utf8');
  const before = sandbox.VERSIONS.length;
  vm.runInContext(text, sandbox, { filename: file });
  if (sandbox.VERSIONS.length !== before + 1) throw new Error(`${file}: expected exactly one V() call`);
  const ver = sandbox.VERSIONS[before];

  const nodes = ver.nodes.map((n) => {
    const out = strip({ ...n, dash: n.dash || undefined, dashed: n.dashed || undefined });
    if (abd.has(n.id)) out.abd = true;
    if (n.kind === 'chip' || n.kind === 'mini') {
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

  const scenario = ver.tag === 'voorstel';
  platen.push(
    strip({
      slug: ver.id.toLowerCase(),
      soort: scenario ? 'scenario' : 'gedateerd',
      peildatum: scenario ? undefined : peildatum(ver.id),
      nav: ver.nav,
      titel: ver.t,
      bijschrift: ver.p ?? '',
      bijschrift_abd: ver.pa,
      viewbox_hoogte: ver.vb,
      volgorde,
      layout: { nodes, edges },
      bevroren: frozen.get(file) === sha256(text),
    }),
  );
});

mkdirSync(uit, { recursive: true });
writeFileSync(path.join(uit, 'import.json'), JSON.stringify({ platen, koppelingen: {} }, null, 2));
writeFileSync(path.join(uit, 'personen.json'), JSON.stringify([...personen.values()], null, 2));
console.log(
  `${platen.length} platen (${platen.filter((p) => p.bevroren).length} bevroren), ` +
    `${personen.size} personen, naar ${uit}`,
);
