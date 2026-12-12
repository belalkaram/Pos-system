// Switch the UI between the classic design and the glass design: npm run design:classic | design:glass
// Only the design files change (the diff of the `design-glass` merge); later work and the database are untouched.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const git = (...args) =>
  execFileSync('git', ['-c', `safe.directory=${root.replace(/\\/g, '/')}`, ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const stop = (message) => { console.error(message); process.exit(1); };

const target = process.argv[2];
if (target !== 'classic' && target !== 'glass') stop('Usage: node scripts/switch-design.mjs classic|glass');

if (existsSync(path.join(root, 'styles', 'odoo.css'))) stop('التصميم الحالي Odoo، والتبديل classic/glass متوقف. للرجوع استخدم git revert لـ commit تصميم Odoo (راجع docs/DECISIONS.md).');

const current = existsSync(path.join(root, 'styles', 'glass.css')) ? 'glass' : 'classic';
if (current === target) {
  console.log(`التصميم الحالي هو "${target}" بالفعل.`);
  process.exit(0);
}

try { git('rev-parse', '--verify', 'design-glass^{commit}'); }
catch { stop('العلامة design-glass غير موجودة. شغّل: git fetch origin --tags'); }

if (git('status', '--porcelain', '--untracked-files=no')) stop('فيه تعديلات لسه من غير commit. احفظها الأول ثم أعد المحاولة.');

try {
  git(target === 'classic' ? 'revert' : 'cherry-pick', '--no-commit', '-m', '1', 'design-glass');
  git('commit', '-m', `design: switch to ${target}`);
} catch (error) {
  git('reset', '--merge'); // the tree was clean before we started
  stop(`تعذر التبديل (غالباً فيه تعديلات جديدة على نفس ملفات التصميم). ما اتغيرش أي شيء.\n${error.stderr || error.message}`);
}

console.log(`تم التبديل إلى التصميم "${target}".`);
console.log('للمعاينة:  npm run dev');
console.log('للرفع على GitHub:  git push origin main');
