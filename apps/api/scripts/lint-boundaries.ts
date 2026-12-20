import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MODULES_DIR = path.join(__dirname, '..', 'src', 'modules');

/**
 * Enforces modular monolith boundary discipline (`R36`, `T-M1-10`):
 * A module may ONLY import another module via its public `index.js` / `index.ts` barrel,
 * never by reaching into another module's internal `.routes.ts` or `.service.ts` files.
 */
async function main() {
  const modules = await fs.readdir(MODULES_DIR, { withFileTypes: true });
  const moduleNames = modules.filter((d) => d.isDirectory()).map((d) => d.name);
  const violations: string[] = [];

  for (const modName of moduleNames) {
    const modPath = path.join(MODULES_DIR, modName);
    const files = await fs.readdir(modPath);
    for (const file of files) {
      if (!file.endsWith('.ts')) continue;
      const content = await fs.readFile(path.join(modPath, file), 'utf8');
      const importRegex = /from\s+['"](\.\.\/([^/'"]+)\/([^'"]+))['"]/g;
      let match: RegExpExecArray | null;
      while ((match = importRegex.exec(content)) !== null) {
        const targetMod = match[2]!;
        const targetFile = match[3]!;
        if (
          moduleNames.includes(targetMod) &&
          targetMod !== modName &&
          targetFile !== 'index.js' &&
          targetFile !== 'index.ts'
        ) {
          violations.push(
            `${modName}/${file} imports internal file '${match[1]}' (must import '../${targetMod}/index.js')`,
          );
        }
      }
    }
  }

  if (violations.length > 0) {
    console.error('Module boundary violations found:');
    for (const v of violations) console.error(`  - ${v}`);
    process.exit(1);
  }
  console.log(`Module boundaries OK (${moduleNames.length} modules checked, 0 violations).`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
