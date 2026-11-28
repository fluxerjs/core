/**
 * Guard against the `users.resolve` bug class: `_patch` methods must never
 * assign `data.*` fields unconditionally, because partial gateway/REST payloads
 * omit unchanged fields and would clobber known values with `undefined`.
 *
 * Every `this.x = data.y` assignment inside a `_patch` method must be guarded by
 * an `if (data.y !== undefined)` (same line, previous line, or enclosing block).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const domainDir = path.join(root, 'packages', 'fluxer-core', 'src', 'Domain');

function* walk(dir: string): Generator<string> {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) yield full;
  }
}

const ASSIGN_RE = /this\.[\w#]+\s*=\s*data\./;
const GUARD_RE =
  /if\s*\(.*!== undefined\)|if\s*\(\s*data\.[\w.]+\s*\)|if\s*\(\s*'[\w]+'\s+in\s+data/;

function checkFile(file: string): string[] {
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  const problems: string[] = [];
  let inPatch = false;
  let braceDepth = 0;
  let patchStartDepth = 0;
  /** Stack of block depths that were opened by a data guard. */
  const guardedDepths = new Set<number>();
  let prevLineWasGuard = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!inPatch) {
      if (/^\s*(override\s+)?_patch\s*\(/.test(line)) {
        inPatch = true;
        patchStartDepth = braceDepth;
        guardedDepths.clear();
        prevLineWasGuard = false;
      }
    } else {
      const isGuard = GUARD_RE.test(line);
      if (ASSIGN_RE.test(line)) {
        const guarded =
          isGuard || prevLineWasGuard || [...guardedDepths].some((d) => braceDepth > d);
        if (!guarded) {
          problems.push(
            `${path.relative(root, file)}:${i + 1}: unguarded _patch assignment: ${line.trim()}`,
          );
        }
      }
      if (isGuard && line.includes('{')) guardedDepths.add(braceDepth);
      prevLineWasGuard = isGuard && !line.includes('{');
    }
    braceDepth += (line.match(/\{/g) ?? []).length - (line.match(/\}/g) ?? []).length;
    if (inPatch) {
      for (const d of [...guardedDepths]) {
        if (braceDepth <= d) guardedDepths.delete(d);
      }
      if (braceDepth <= patchStartDepth && line.includes('}')) inPatch = false;
    }
  }
  return problems;
}

const problems = [...walk(domainDir)].flatMap(checkFile);
if (problems.length > 0) {
  console.error(`check-patch-guards: ${problems.length} unguarded _patch assignment(s)`);
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log('check-patch-guards — ok');
