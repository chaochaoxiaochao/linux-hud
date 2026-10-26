// Browser verification serves only public UI assets and synthetic data.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const types = { '.html': 'text/html', '.mjs': 'text/javascript', '.css': 'text/css' };
const files = new Set(['index.html', 'app.mjs', 'presentation.js', 'menuState.js', 'demo.mjs', 'style.css',
  'sources.mjs']);
const server = createServer(async (request, response) => {
  const path = new URL(request.url, 'http://127.0.0.1').pathname;
  const name = path === '/' ? 'index.html' : path.slice(1);
  if (!['GET', 'HEAD'].includes(request.method) || !files.has(name)) {
    response.writeHead(404).end();
    return;
  }
  try {
    const content = name === 'sources.mjs'
      ? `export default ${JSON.stringify(JSON.parse(await readFile(new URL('../extension/sources.json', import.meta.url), 'utf8')))};`
      : await readFile(new URL(['presentation.js', 'menuState.js'].includes(name)
        ? `../extension/${name}` : `../ui/${name}`, import.meta.url));
    const ext = name.slice(name.lastIndexOf('.'));
    response.writeHead(200, { 'Content-Type': `${ext === '.js' ? 'text/javascript' : types[ext]}; charset=utf-8`, 'Cache-Control': 'no-store' });
    response.end(request.method === 'HEAD' ? undefined : content);
  } catch { response.writeHead(500).end(); }
});
server.listen(Number(process.env.PORT || 4173), '127.0.0.1', () => {
  console.log(`Demo only: http://127.0.0.1:${server.address().port}/?demo=1`);
});
