// Every button that adds, edits or deletes must sit behind a permission check, otherwise switching the
// permission off in the roles screen changes nothing on screen.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const MUTATING = /handle(Delete|Cancel\w*(Order)?\(|Edit\b|OpenAdd|OpenEdit)|openEditModal|setShowModal\(true\)|deleteEmployee|approve\w*\(|toggleActive\(/;
const GUARD = /allowed\(|perms\.can|can(Create|Edit|Delete|Void)\b|disabled=\{!/;
// platform console and the roles page enforce their own permissions; modal submit buttons are only reachable
// through a gated opener
const SKIP = /platform|AccessControl|\.test\./;

const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]));

describe('action buttons are permission gated', () => {
  it('the cashier screen hides opening and closing a shift without the shifts permission', () => {
    const pos = fs.readFileSync('pages/POS.tsx', 'utf8');
    expect(pos).toContain("const canShift = allowed('shifts', 'create')");
    expect(pos).toContain('shiftModalRequested && canShift');
    expect(pos).toContain('showCloseShiftModal && canShift');
    expect(pos).toContain('{canShift && (!activeShift ?');
  });

  it('no ungated add / edit / delete / approve button in pages', () => {
    const ungated: string[] = [];
    for (const file of files('pages').filter((f) => f.endsWith('.tsx') && !SKIP.test(f))) {
      const src = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      const visit = (n: ts.Node) => {
        const handler = ts.isJsxAttribute(n) && n.name.getText() === 'onClick' ? n.initializer?.getText() ?? '' : '';
        // the save button of an add/edit modal is reachable only through its gated opener
        if (ts.isJsxAttribute(n) && MUTATING.test(handler) && !/\? handleEdit : handleAdd/.test(handler)) {
          let guarded = GUARD.test(n.parent.getText());
          for (let p: ts.Node = n; !guarded && p.parent && !ts.isFunctionDeclaration(p); p = p.parent) {
            if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) guarded = GUARD.test(p.left.getText());
          }
          if (!guarded) ungated.push(`${file}:${src.getLineAndCharacterOfPosition(n.pos).line + 1} ${n.initializer!.getText()}`);
        }
        ts.forEachChild(n, visit);
      };
      visit(src);
    }
    expect(ungated).toEqual([]);
  });
});
