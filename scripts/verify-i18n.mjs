#!/usr/bin/env node
// Automated AR/EN localization verification task (`npm run verify:i18n`).
// Scans UI screens, shared components, print templates, and TRANSLATIONS dictionary
// for hardcoded Arabic/English strings, missing useLanguage(), literal dir="rtl",
// and hardcoded date locales.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const AR_RE = /[\u0600-\u06FF]/;
const LANG_GUARD_RE =
  /(?:language|lang|locale)\s*===?\s*['"](?:ar|en)(?:-[A-Z]{2})?['"]|(?:language|lang|locale)\s*!==?\s*['"](?:ar|en)(?:-[A-Z]{2})?['"]|\b(?:ar|isAr|isRTL)\s*\?|nameAr|labelAr|titleAr|messageAr|currencyAr|restaurantNameAr|branchNameAr|addressAr/;
const AR_NORM_RE = /\.replace\(\s*\/[^\n/]+\/[gimsuy]*\s*,\s*['"][\u0600-\u06FF]['"]\s*\)/;
const HARDCODED_DIR_RE = /\bdir=["']rtl["']/;
const HARDCODED_LOCALE_RE = /\.toLocale(?:Date|Time)?String\(\s*['"](?:ar-EG|ar-SA|en-US)['"]/;
const JSX_EN_RE = />([A-Za-z][A-Za-z0-9 &/\-\?!,:]{3,})</;
const ATTR_EN_RE = /\b(?:placeholder|title|aria-label|label)=["']([A-Za-z][A-Za-z0-9 &/\-\.]{3,})["']/;

/**
 * Pure scanner for a single source file. Returns an array of violations:
 * { file, line, rule, text }
 */
export function scanSource(filePath, content) {
  const issues = [];
  const lines = content.split(/\r?\n/);
  const normPath = filePath.replace(/\\/g, '/');
  const isTsx = normPath.endsWith('.tsx');
  const usesLangHook = /useLanguage(?:Code)?\s*\(/.test(content);

  let inBlockComment = false;
  let hasUserFacingStrings = false;
  let inBilingualDict = false;
  let dictBraceDepth = 0;
  let inLangTernary = false;
  let ternaryBracketDepth = 0;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();

    if (inBlockComment) {
      if (trimmed.includes('*/')) inBlockComment = false;
      continue;
    }
    if (trimmed.startsWith('/*')) {
      if (!trimmed.includes('*/')) inBlockComment = true;
      continue;
    }
    if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('*') || (trimmed.startsWith('{/*') && trimmed.endsWith('*/}'))) continue;
    if (/^\s*(?:import|export\s+type|type|interface)\b/.test(raw)) continue;

    // Track bilingual dictionary blocks like `const LABELS = { ar: { ... }, en: { ... } }`
    if (!inBilingualDict && /\bLABELS\b.*\{|\bar\s*:\s*\{/.test(raw) && /\ben\s*:/.test(lines.slice(i, Math.min(lines.length, i + 40)).join(' '))) {
      inBilingualDict = true;
      dictBraceDepth = (raw.match(/\{/g) || []).length - (raw.match(/\}/g) || []).length;
      if (dictBraceDepth <= 0) inBilingualDict = false;
      continue;
    }
    if (inBilingualDict) {
      dictBraceDepth += (raw.match(/\{/g) || []).length - (raw.match(/\}/g) || []).length;
      if (dictBraceDepth <= 0) inBilingualDict = false;
      continue;
    }

    // Track multi-line `ar ? [ ... ] : [ ... ]` or `language === 'ar' ? [ ... ] : [ ... ]` blocks
    if (!inLangTernary && /(?:language\s*===?\s*['"]ar['"]|\bar)\s*\?\s*\[/.test(raw)) {
      inLangTernary = true;
      ternaryBracketDepth = (raw.match(/\[/g) || []).length - (raw.match(/\]/g) || []).length;
      if (ternaryBracketDepth <= 0) inLangTernary = false;
      continue;
    }
    if (inLangTernary) {
      ternaryBracketDepth += (raw.match(/\[/g) || []).length - (raw.match(/\]/g) || []).length;
      if (ternaryBracketDepth <= 0 && !/\]\s*:\s*\[/.test(raw)) inLangTernary = false;
      if (/\]\s*:\s*\[/.test(raw)) ternaryBracketDepth += 1;
      continue;
    }

    // 1. Literal dir="rtl"
    if (HARDCODED_DIR_RE.test(raw)) {
      issues.push({ file: normPath, line: i + 1, rule: 'HARDCODED_DIR_RTL', text: trimmed.slice(0, 120) });
    }

    // 2. Hardcoded locale in toLocale*String
    const ctxWindow = lines.slice(Math.max(0, i - 1), Math.min(lines.length, i + 2)).join(' ');
    if (HARDCODED_LOCALE_RE.test(raw) && !/(?:language|lang)\s*===?\s*['"](?:ar|en)['"]/.test(ctxWindow)) {
      issues.push({ file: normPath, line: i + 1, rule: 'HARDCODED_LOCALE', text: trimmed.slice(0, 120) });
    }

    // 3. Unconditional Arabic UI text
    if (AR_RE.test(raw) && !AR_NORM_RE.test(raw)) {
      hasUserFacingStrings = true;
      const withoutRegex = raw.replace(/(^|[=(\[,:?&|;\s])\/(?![>*])[^/\n]+\/[gimsuy]*/g, '$1');
      if (AR_RE.test(withoutRegex) && !LANG_GUARD_RE.test(ctxWindow)) {
        issues.push({ file: normPath, line: i + 1, rule: 'HARDCODED_AR', text: trimmed.slice(0, 120) });
      }
    }

    // 4. Unconditional English JSX text or UI attributes (e.g. visible in Arabic mode)
    if (isTsx && !/^\s*(?:const|let|var)\b/.test(raw)) {
      const jsxMatch = JSX_EN_RE.exec(raw);
      const attrMatch = ATTR_EN_RE.exec(raw);
      const enCandidate = jsxMatch?.[1] || attrMatch?.[1];
      if (enCandidate && /[A-Za-z]{2,}/.test(enCandidate) && !LANG_GUARD_RE.test(ctxWindow)) {
        hasUserFacingStrings = true;
        issues.push({ file: normPath, line: i + 1, rule: 'HARDCODED_EN', text: enCandidate.trim().slice(0, 120) });
      }
    }
  }

  // 5. Missing useLanguage() in .tsx files that render UI strings
  if (isTsx && hasUserFacingStrings && !usesLangHook && !normPath.endsWith('Atoms.tsx') && !normPath.endsWith('Modal.tsx')) {
    issues.push({ file: normPath, line: 1, rule: 'MISSING_USE_LANGUAGE', text: 'File contains UI text without useLanguage() / useLanguageCode()' });
  }

  return issues;
}

function collectFiles(rootDir) {
  const targets = [];
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (['node_modules', 'dist', 'dist-server', '.git', '.claude', '.data'].includes(ent.name)) continue;
        walk(full);
      } else if (ent.name.endsWith('.tsx') && !ent.name.endsWith('.test.tsx')) {
        targets.push(full);
      }
    }
  };
  const appTsx = path.join(rootDir, 'App.tsx');
  if (fs.existsSync(appTsx)) targets.push(appTsx);
  walk(path.join(rootDir, 'pages'));
  walk(path.join(rootDir, 'components'));
  const printSvc = path.join(rootDir, 'utils', 'printService.ts');
  if (fs.existsSync(printSvc)) targets.push(printSvc);
  return targets.sort();
}

export function checkTranslationsParity(constantsPath = path.join(ROOT, 'constants.ts')) {
  const src = fs.readFileSync(constantsPath, 'utf8');
  const enMatch = src.match(/en:\s*\{([\s\S]*?)\n\s*\},\s*\n\s*ar:/);
  const arMatch = src.match(/ar:\s*\{([\s\S]*?)\n\s*\}\s*\n\};/);
  if (!enMatch || !arMatch) return [];

  const extractKeys = (block) => {
    const map = new Map();
    for (const line of block.split(/\r?\n/)) {
      const m = line.match(/^\s*([a-zA-Z0-9_]+)\s*:\s*['"](.*)['"]\s*,?\s*$/);
      if (m) map.set(m[1], m[2]);
    }
    return map;
  };

  const en = extractKeys(enMatch[1]);
  const ar = extractKeys(arMatch[1]);
  const issues = [];

  for (const [k, v] of en) {
    if (!ar.has(k)) issues.push({ file: 'constants.ts', line: 1, rule: 'TRANSLATIONS_PARITY', text: `Missing AR key: ${k}` });
    if (AR_RE.test(v)) issues.push({ file: 'constants.ts', line: 1, rule: 'TRANSLATIONS_PARITY', text: `Arabic chars in EN key: ${k}` });
  }
  for (const [k, v] of ar) {
    if (!en.has(k)) issues.push({ file: 'constants.ts', line: 1, rule: 'TRANSLATIONS_PARITY', text: `Missing EN key: ${k}` });
    if (/^[A-Za-z0-9\s\-/().]+$/.test(v) && v.length > 3) {
      issues.push({ file: 'constants.ts', line: 1, rule: 'TRANSLATIONS_PARITY', text: `Untranslated English in AR key: ${k}="${v}"` });
    }
  }
  return issues;
}

function runCli() {
  const args = process.argv.slice(2);
  const strict = args.includes('--strict');
  const jsonMode = args.includes('--json');
  const fileIdx = args.indexOf('--file');
  const fileFilter = fileIdx >= 0 ? (args[fileIdx + 1] || '').toLowerCase() : '';

  const files = collectFiles(ROOT).filter((f) =>
    !fileFilter || path.relative(ROOT, f).replace(/\\/g, '/').toLowerCase().includes(fileFilter)
  );

  const allIssues = [...checkTranslationsParity()];
  const byFile = new Map();

  for (const abs of files) {
    const rel = path.relative(ROOT, abs).replace(/\\/g, '/');
    const content = fs.readFileSync(abs, 'utf8');
    const found = scanSource(rel, content);
    if (found.length) {
      allIssues.push(...found);
      byFile.set(rel, found);
    }
  }

  if (jsonMode) {
    console.log(JSON.stringify({ totalIssues: allIssues.length, filesWithIssues: byFile.size, issues: allIssues }, null, 2));
    process.exit(strict && allIssues.length > 0 ? 1 : 0);
  }

  const ruleCounts = {};
  for (const iss of allIssues) ruleCounts[iss.rule] = (ruleCounts[iss.rule] || 0) + 1;

  console.log('\n=== i18n AR/EN Verification Report ===');
  console.log(`Scanned files: ${files.length} | Files with issues: ${byFile.size} | Total issues: ${allIssues.length}`);
  console.log('By rule:', ruleCounts);

  const ranked = [...byFile.entries()].sort((a, b) => b[1].length - a[1].length);
  if (ranked.length) {
    console.log('\nTop files needing localization fixes:');
    for (const [file, list] of ranked.slice(0, 30)) {
      const breakdown = list.reduce((acc, x) => { acc[x.rule] = (acc[x.rule] || 0) + 1; return acc; }, {});
      console.log(`  - ${file}: ${list.length} (${Object.entries(breakdown).map(([k, v]) => `${k}:${v}`).join(', ')})`);
    }
  } else {
    console.log('\nAll scanned files passed AR/EN localization checks!');
  }

  if (strict && allIssues.length > 0) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runCli();
}
