// The pinned upstream package ships TypeScript, not compiled JavaScript.
// Node's native stripper normally excludes node_modules. Limit this hook to
// this one package and remove it after loading its existing, tested readers.
import { createRequire, registerHooks, stripTypeScriptTypes } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const root = pathToFileURL(`${dirname(require.resolve('@maxiaochao/pi-openai-account-pool/package.json'))}/`).href;
const hook = registerHooks({
  load(url, context, next) {
    if (!url.startsWith(root) || !url.endsWith('.ts')) return next(url, context);
    return {
      format: 'module', shortCircuit: true,
      source: stripTypeScriptTypes(readFileSync(new URL(url), 'utf8'), { sourceUrl: url }),
    };
  },
});

let modules;
try {
  modules = await Promise.all([
    import('@maxiaochao/pi-openai-account-pool/src/auth.ts'),
    import('@maxiaochao/pi-openai-account-pool/src/store.ts'),
    import('@maxiaochao/pi-openai-account-pool/src/usage.ts'),
  ]);
} finally {
  hook.deregister();
}
export const { poolSnapshotFromEntries, accountIdOf, accountProfileOf } = modules[0];
export const { readAuthEntries, readPoolState, poolEntryKey } = modules[1];
export const { fetchAccountUsage, storedUsage } = modules[2];
