// SPDX-License-Identifier: GPL-3.0-only
// corpus:accept regenerates the corpus goldens (M1-WP8, M4-WP5). The TS engine
// is the reference, so generation runs through vitest — plain node cannot
// import the TS sources. Never hand-edit testdata/corpus/** artifacts; rerun
// this instead. Go replays the parse goldens byte-for-byte (internal/corpus)
// — parity gate. Export goldens (export.mmd, M4-WP5) are TS-only: the Go
// replay job has no converters (corpus.test.ts layout note). Sequence export
// goldens (export.<flow>.seq.mmd, M6-WP7) are TS-only for the same reason.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { argv } from 'node:process';

const bin = join(process.cwd(), 'node_modules', '.bin', 'vitest');

function accept(files) {
  return spawnSync(bin, ['run', ...files], {
    stdio: 'inherit',
    env: { ...process.env, CORPUS_FIXTURE: '1', EXPORT_FIXTURE: '1' },
  });
}

if (argv[1]?.endsWith('corpus-accept.mjs')) {
  // New corpus directories need their canonical.pcd before the exporter modules
  // enumerate cases. A single parallel Vitest invocation can evaluate the export
  // suites before the corpus writer runs, silently skipping the new export.
  const corpus = accept(['web/src/engine/format/corpus.test.ts']);
  if (corpus.status !== 0) process.exit(corpus.status ?? 1);
  const exports = accept([
    'web/src/engine/format/mermaidExport.test.ts',
    'web/src/engine/format/mermaidSequenceExport.test.ts',
  ]);
  process.exit(exports.status ?? 1);
}
