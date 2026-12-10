import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { buildStatic, PUBLIC_EXTENSIONS } from "../scripts/build-static.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function tempDir(name) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `groupflow-${name}-`));
}

test("the static build holds only the public page and browser files", () => {
  const out = path.join(tempDir("build"), "dist");
  try {
    // Compare with forward slashes so the test also passes on Windows.
    const files = buildStatic({ outDir: out }).files.map((file) => file.split(path.sep).join("/"));

    assert.ok(files.includes("index.html"));
    for (const required of ["src/app.js", "src/api.js", "src/styles.css", "src/landing.css", "src/landing.js", "src/landing-shader.js"]) {
      assert.ok(files.includes(required), `${required} must be in the build`);
    }

    for (const file of files) {
      const top = file.split("/")[0];
      assert.ok(top === "index.html" || top === "src", `unexpected top-level entry: ${file}`);
      if (file !== "index.html") {
        assert.ok(PUBLIC_EXTENSIONS.has(path.extname(file)), `unexpected file type: ${file}`);
      }
      assert.doesNotMatch(file, /(^|\/)\.|\.env|\.test\.|\.md$|\.json$|\.pdf$/, `must not be published: ${file}`);
    }

    // Nothing that belongs to the server, the tests, or the docs.
    for (const forbidden of ["server", "test", "docs", "scripts", "node_modules", "package.json", "package-lock.json", ".env", ".env.example", "README.md", "vercel.json", ".github"]) {
      assert.equal(fs.existsSync(path.join(out, forbidden)), false, `${forbidden} must not be in the build`);
    }
    const everything = files.map((file) => fs.readFileSync(path.join(out, file), "utf8")).join("\n");
    assert.doesNotMatch(everything, /MONGODB_URI|RESEND_API_KEY|REGISTRATION_CODE_PEPPER|TURNSTILE_SECRET_KEY|PROXY_SHARED_SECRET/);

    // Files are copied byte for byte.
    for (const file of files) {
      assert.deepEqual(
        fs.readFileSync(path.join(out, file)),
        fs.readFileSync(path.join(repoRoot, file)),
        `${file} must match the source`,
      );
    }
  } finally {
    fs.rmSync(path.dirname(out), { recursive: true, force: true });
  }
});

test("the built page reaches the API only through relative /api paths", () => {
  const out = path.join(tempDir("build"), "dist");
  try {
    const { files } = buildStatic({ outDir: out });
    const scripts = files.filter((file) => file.endsWith(".js"))
      .map((file) => fs.readFileSync(path.join(out, file), "utf8")).join("\n");
    assert.match(scripts, /["'`]\/api\//, "API calls use same-origin paths");
    assert.doesNotMatch(scripts, /https?:\/\/[^"'`\s]*\/api\//, "no backend address is baked into the browser code");
    assert.doesNotMatch(scripts, /localStorage\.setItem\([^)]*(token|session|password)/i, "no credentials in localStorage");
  } finally {
    fs.rmSync(path.dirname(out), { recursive: true, force: true });
  }
});

test("the build refuses a source tree with a non-public file, and writes nothing", () => {
  const root = tempDir("root");
  const out = path.join(tempDir("out"), "dist");
  try {
    fs.mkdirSync(path.join(root, "src"));
    fs.writeFileSync(path.join(root, "index.html"), '<script type="module" src="src/app.js"></script>');
    fs.writeFileSync(path.join(root, "src/app.js"), "export {};\n");
    fs.writeFileSync(path.join(root, "src/.env"), "SECRET=1\n");
    assert.throws(() => buildStatic({ root, outDir: out }), /not on the public list/);
    assert.equal(fs.existsSync(out), false);

    fs.rmSync(path.join(root, "src/.env"));
    fs.writeFileSync(path.join(root, "src/notes.md"), "private notes\n");
    assert.throws(() => buildStatic({ root, outDir: out }), /notes\.md/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(path.dirname(out), { recursive: true, force: true });
  }
});

test("the build fails when the page refers to a file that is not there", () => {
  const root = tempDir("root");
  const out = path.join(tempDir("out"), "dist");
  try {
    fs.mkdirSync(path.join(root, "src"));
    fs.writeFileSync(path.join(root, "index.html"), '<link rel="stylesheet" href="src/missing.css"><script type="module" src="src/app.js"></script>');
    fs.writeFileSync(path.join(root, "src/app.js"), 'import "./gone.js";\n');
    assert.throws(() => buildStatic({ root, outDir: out }), /missing\.css|gone\.js/);
    assert.equal(fs.existsSync(out), false, "a failed build leaves no partial output");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(path.dirname(out), { recursive: true, force: true });
  }
});

test("the build refuses to write over the repository or its source folders", () => {
  assert.throws(() => buildStatic({ outDir: repoRoot }), /must not be the repository root/);
  assert.throws(() => buildStatic({ outDir: path.join(repoRoot, "src", "out") }), /inside src/);
});
