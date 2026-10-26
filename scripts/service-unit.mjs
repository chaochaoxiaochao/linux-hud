import { dirname, isAbsolute } from 'node:path';

export function quoteUnit(value, command = false) {
  if (/[\0\r\n]/.test(value)) throw new Error('Invalid newline/control character in service configuration.');
  const quoted = value.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('%', '%%');
  return `"${command ? quoted.replaceAll('$', () => '$$') : quoted}"`;
}

export function serviceUnit({ node, installation, env = {}, path }) {
  if (!isAbsolute(node) || !isAbsolute(installation)) throw new Error('Service paths must be absolute.');
  const variables = { ...env, HUD_SCHEMA_DIR: `${installation}/schemas`, PATH: `${dirname(node)}:${path || '/usr/bin:/bin'}` };
  return `[Unit]
Description=Pi Quota HUD background quota collector
After=graphical-session.target
PartOf=graphical-session.target
StartLimitIntervalSec=60
StartLimitBurst=5

[Service]
Type=simple
ExecStart=${quoteUnit(node, true)} ${quoteUnit(`${installation}/backend/src/collector.mjs`, true)} --serve
${Object.entries(variables).map(([key, value]) => {
    if (!/^[A-Z_][A-Z0-9_]*$/.test(key)) throw new Error('Invalid environment variable name.');
    return `Environment=${quoteUnit(`${key}=${value}`)}`;
  }).join('\n')}
Restart=on-failure
RestartSec=5
KillMode=control-group
TimeoutStopSec=15
UMask=0077
RuntimeDirectory=pi-quota-hud
RuntimeDirectoryMode=0700
NoNewPrivileges=true

[Install]
WantedBy=graphical-session.target
`;
}
