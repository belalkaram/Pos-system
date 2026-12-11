import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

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
    plugins: [react(), cspPlugin()],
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
