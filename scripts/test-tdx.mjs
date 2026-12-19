// node scripts/test-tdx.mjs — use the same SQLite ABI as the desktop app.
import { buildSync } from 'esbuild'
import { spawnSync } from 'node:child_process'
import electron from 'electron'

const bundle = buildSync({
  define: { 'import.meta.env.DEV': 'false' },
  entryPoints: ['scripts/tdx-check.ts'], bundle: true, platform: 'node', write: false,
  external: ['electron', 'better-sqlite3']
})
const test = spawnSync(electron, ['-'], {
  input: bundle.outputFiles[0].contents, stdio: ['pipe', 'inherit', 'inherit'],
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
})
if (test.error) throw test.error
process.exitCode = test.status ?? 1
