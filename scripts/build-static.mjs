/**
 * Builds the public frontend into one directory (default: dist/).
 *
 *   node scripts/build-static.mjs            # writes dist/
 *   node scripts/build-static.mjs --out DIR  # writes DIR
 *
 * The output holds only what a browser needs: index.html and the files in
 * src/ (browser JavaScript and CSS). Nothing else in the repository is copied:
 * no server code, tests, docs, scripts, package files, or .env files. There is
 * no bundling or transpiling; files are copied byte for byte.
 *
 * The build fails, rather than guessing, when src/ holds a file type that is
 * not on the public list, or when a file the page refers to is missing.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** File types that may be published. Anything else in src/ stops the build. */
export const PUBLIC_EXTENSIONS = new Set([
  ".js", ".css", ".svg", ".png", ".jpg", ".jpeg", ".webp", ".avif", ".gif", ".ico", ".woff2",
]);

/** Names that must never be published, whatever their extension. */
const FORBIDDEN_NAME = /^\.|\.env|\.test\.|\.map$/i;

function listFiles(dir, base = dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Refusing to publish a symbolic link: ${path.relative(base, full)}`);
    if (entry.isDirectory()) out.push(...listFiles(full, base));
    else out.push(path.relative(base, full));
  }
  return out.sort();
}

function localReferences(html) {
  const refs = new Set();
  for (const match of html.matchAll(/\b(?:src|href)="([^"#?]+)(?:[?#][^"]*)?"/g)) {
    const ref = match[1];
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(ref)) continue; // https:, data:, mailto:, //host
    refs.add(ref.replace(/^\//, ""));
  }
  return [...refs];
}

function relativeImports(source) {
  const refs = new Set();
  for (const match of source.matchAll(/\b(?:import|from)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g)) refs.add(match[1]);
  return [...refs];
}

export function buildStatic({ outDir = path.join(repoRoot, "dist"), root = repoRoot, log = () => {} } = {}) {
  const out = path.resolve(outDir);
  const rootResolved = path.resolve(root);
  if (out === rootResolved || rootResolved.startsWith(out + path.sep)) {
    throw new Error("The output directory must not be the repository root or contain it.");
  }
  const insideSource = [path.join(rootResolved, "src"), path.join(rootResolved, "server")]
    .some((dir) => out === dir || out.startsWith(dir + path.sep));
  if (insideSource) throw new Error("The output directory must not be inside src/ or server/.");

  const srcDir = path.join(rootResolved, "src");
  const sources = listFiles(srcDir);
  const rejected = sources.filter(
    (file) => !PUBLIC_EXTENSIONS.has(path.extname(file).toLowerCase())
      || file.split(path.sep).some((part) => FORBIDDEN_NAME.test(part)),
  );
  if (rejected.length > 0) {
    throw new Error(
      `src/ contains files that are not on the public list, so nothing was built: ${rejected.join(", ")}`,
    );
  }

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, "src"), { recursive: true });

  const html = fs.readFileSync(path.join(rootResolved, "index.html"), "utf8");
  fs.writeFileSync(path.join(out, "index.html"), html);
  for (const file of sources) {
    const target = path.join(out, "src", file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(srcDir, file), target);
  }

  // Every local file the page or a module refers to must be in the output.
  const missing = [];
  for (const ref of localReferences(html)) {
    if (!fs.existsSync(path.join(out, ref))) missing.push(`index.html -> ${ref}`);
  }
  for (const file of sources.filter((name) => name.endsWith(".js"))) {
    const source = fs.readFileSync(path.join(out, "src", file), "utf8");
    for (const ref of relativeImports(source)) {
      const resolved = path.resolve(path.dirname(path.join(out, "src", file)), ref);
      if (!resolved.startsWith(out + path.sep) || !fs.existsSync(resolved)) {
        missing.push(`src/${file} -> ${ref}`);
      }
    }
  }
  if (missing.length > 0) {
    fs.rmSync(out, { recursive: true, force: true });
    throw new Error(`The page refers to files that are not in the build: ${missing.join("; ")}`);
  }

  const files = listFiles(out);
  const bytes = files.reduce((sum, file) => sum + fs.statSync(path.join(out, file)).size, 0);
  log(`Built ${files.length} files (${(bytes / 1024).toFixed(1)} KB) into ${path.relative(rootResolved, out) || out}`);
  for (const file of files) log(`  ${file}`);
  return { outDir: out, files, bytes };
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const outFlag = process.argv.indexOf("--out");
  const outDir = outFlag >= 0 && process.argv[outFlag + 1]
    ? path.resolve(process.cwd(), process.argv[outFlag + 1])
    : undefined;
  try {
    buildStatic({ outDir, log: console.log });
  } catch (error) {
    console.error(`Static build failed: ${error.message}`);
    process.exit(1);
  }
}
