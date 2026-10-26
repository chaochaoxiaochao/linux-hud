import definitions from '../extension/sources.json' with { type: 'json' };

export const SOURCES = definitions;

export function sourceDefinition(id) {
  const source = SOURCES.find(source => source.id === id);
  if (!source) throw new Error(`Unregistered source: ${id}`);
  return source;
}

export function sourceMetadata(source) {
  const { id, title, panelTitle, subtitle, accountAlias, accountBadge } = source;
  return { id, title, panelTitle, subtitle, accountAlias, accountBadge };
}

export async function createReaders({
  env = process.env, definitions = SOURCES, load = path => import(path),
} = {}) {
  const ids = new Set();
  for (const source of definitions) {
    if (!/^[a-z][a-z0-9-]*$/.test(source.id) || ids.has(source.id) ||
        !/^[a-z][a-z0-9-]*\.mjs$/.test(source.reader) ||
        !Number.isInteger(source.position) || source.position < 0 ||
        !['title', 'panelTitle', 'subtitle', 'accountAlias', 'accountBadge', 'managementTitle', 'managementNotice']
          .every(key => typeof source[key] === 'string')) throw new Error('Invalid source registration.');
    ids.add(source.id);
  }
  return Object.fromEntries(await Promise.all(definitions.map(async source => {
    const module = await load(new URL(source.reader, import.meta.url).href);
    if (typeof module.createReader !== 'function') throw new Error(`Source ${source.id} must export createReader.`);
    const read = module.createReader({ env });
    if (typeof read !== 'function') throw new Error(`Source ${source.id} must create a reader.`);
    const metadata = sourceMetadata(source);
    const reader = async signal => {
      const result = await read(signal);
      if (result?.id !== source.id) throw new Error('Source result identity mismatch.');
      return { ...result, ...metadata };
    };
    reader.source = metadata;
    return [source.id, reader];
  })));
}
