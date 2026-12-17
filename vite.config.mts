import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// Dev server only (never in the build, never on the network): the login page at #/login/demo reads the local
// demo accounts from .data/dev.env (written by npm run dev:local, git-ignored).
const demoAccountsPlugin = (): Plugin => ({
  name: 'dev-demo-accounts',
  apply: 'serve',
  configureServer(server) {
    server.middlewares.use('/__dev/demo-accounts.json', async (req, res) => {
      const addr = req.socket.remoteAddress ?? '';
      const local = addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
      if (!local) { res.statusCode = 403; res.end(); return; }
      // loaded through Vite (TypeScript source): the config file itself is bundled as CommonJS and cannot import it
      const { DEMO_DATASETS, DEMO_OWNER_USERNAME, DEMO_STORES } = await server.ssrLoadModule('/server/demo/demoData.ts');
      const env: Record<string, string> = {};
      try {
        const text = readFileSync(fileURLToPath(new URL('.data/dev.env', import.meta.url)), 'utf8');
        for (const line of text.split(/\r?\n/)) {
          const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
          if (m) env[m[1]] = m[2];
        }
      } catch {
        res.statusCode = 503;
        res.setHeader('content-type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ error: 'run npm run dev:local first (no .data/dev.env yet)' }));
        return;
      }
      const body = {
        superAdmin: { email: env.PLATFORM_ADMIN_EMAIL ?? '', password: env.PLATFORM_ADMIN_PASSWORD ?? '' },
        stores: DEMO_STORES.map((s) => {
          const ds = DEMO_DATASETS[s.vertical];
          return {
            ...s, username: DEMO_OWNER_USERNAME, password: env.DEMO_OWNER_PASSWORD ?? '',
            sample: {
              categories: ds.categories.length,
              items: ds.menuItems.length + ds.products.length,
              inventory: ds.inventory.length,
              customers: ds.customers.length,
              suppliers: ds.suppliers.length,
              tables: ds.tables.length,
            },
          };
        }),
      };
      res.setHeader('content-type', 'application/json; charset=utf-8');
      res.setHeader('cache-control', 'no-store');
      res.end(JSON.stringify(body));
    });
  },
});

// Production-only CSP (dev needs HMR inline scripts / websockets).
// 'unsafe-inline' for scripts is required by the print popup windows (utils/printService.ts).
const cspPlugin = (): Plugin => ({
  name: 'inject-csp',
  apply: 'build',
  transformIndexHtml(html) {
    const csp = [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "font-src 'self' data:",
      "img-src 'self' data: blob:",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
    ].join('; ');
    return html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />`);
  },
});

export default defineConfig(() => {
  return {
    base: './',
    server: {
      port: 3000,
      host: '0.0.0.0',
      // web mode: the API server (npm run server:dev) is same-origin for the browser via this proxy
      proxy: {
        '/api': {
          target: process.env.API_URL ?? 'http://127.0.0.1:8080',
          changeOrigin: false,
          // API not running: answer with a clear JSON error instead of a bare 500 (the UI shows the message)
          configure: (proxy) => {
            proxy.on('error', (_err, _req, res) => {
              const r = res as import('http').ServerResponse;
              if (!r || r.headersSent || typeof r.writeHead !== 'function') return;
              r.writeHead(503, { 'content-type': 'application/json; charset=utf-8' });
              r.end(JSON.stringify({ error: { code: 'API_DOWN', message: 'خادم النظام (API) غير مشغّل. شغّل: npm run dev:local بدلاً من npm run dev' } }));
            });
          },
        },
      },
    },
    plugins: [react(), cspPlugin(), demoAccountsPlugin()],
    build: {
      rollupOptions: {
        output: {
          // vite 8 (rolldown): manualChunks is a function of the module id
          manualChunks(id: string) {
            if (!id.includes('node_modules')) return undefined;
            if (/[\\/]node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/.test(id)) return 'react';
            if (/[\\/]node_modules[\\/](recharts|d3-[^\/]+|victory-vendor)[\\/]/.test(id)) return 'charts';
            if (/[\\/]node_modules[\\/]exceljs[\\/]/.test(id)) return 'excel';
            return undefined;
          },
        },
      },
    },
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('.', import.meta.url)),
      }
    }
  };
});
