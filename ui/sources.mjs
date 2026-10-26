// Node demo loader. The preview serves this URL as a generated JS module so
// the browser keeps connect-src 'none' (JSON imports require connect-src).
export { default } from '../extension/sources.json' with { type: 'json' };
