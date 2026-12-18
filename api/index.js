// Vercel Function entry. The real code is server/vercelEntry.ts, bundled by `npm run api:build` (run by Vercel's build
// command, see vercel.json) into one CommonJS file: the bundle carries ESM-only dependencies such as jose, which the
// Vercel runtime cannot require() as separate files.
module.exports = require('../dist-server/vercel.cjs').default;
