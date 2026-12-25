// gzip for JSON answers: opening a store with a year of invoices sends tens of megabytes of very repetitive text.
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import type { RequestHandler } from 'express';

const gzipAsync = promisify(gzip);
const MIN_BYTES = 2048;

export function compressJson(): RequestHandler {
  return (req, res, next) => {
    if (!/\bgzip\b/i.test(String(req.headers['accept-encoding'] ?? ''))) return next();
    const plain = res.json.bind(res);
    res.json = (body: unknown) => {
      const text = JSON.stringify(body);
      if (text === undefined || text.length < MIN_BYTES) return plain(body);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.vary('Accept-Encoding');
      // level 1: about the size of the default level on this data, several times faster; off the main thread
      gzipAsync(text, { level: 1 }).then(
        (buf) => { if (!res.writableEnded) { res.setHeader('Content-Encoding', 'gzip'); res.setHeader('Content-Length', buf.length); res.end(buf); } },
        next,
      );
      return res;
    };
    next();
  };
}
