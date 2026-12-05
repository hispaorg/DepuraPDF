// Desarrollo: arranca Vite y abre Electron apuntando al servidor (recarga en caliente).
const { spawn } = require('node:child_process');

(async () => {
  const { createServer } = await import('vite');
  const server = await createServer({ server: { port: 3000, host: '127.0.0.1' } });
  await server.listen();
  const url = server.resolvedUrls?.local?.[0] ?? 'http://127.0.0.1:3000/';

  const electronPath = require('electron');
  const child = spawn(electronPath, ['.'], {
    stdio: 'inherit',
    env: { ...process.env, VITE_DEV_SERVER_URL: url },
  });

  child.on('exit', async (code) => {
    await server.close();
    process.exit(code ?? 0);
  });
})();
