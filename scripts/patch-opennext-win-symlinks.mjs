/**
 * Windows OpenNext fix: esbuild cannot readdir pnpm SYMLINKD reparse points
 * ("Access is denied") even when Developer Mode allows creating them.
 * Force materialize (real copies) during copyTracedFiles, and materialize
 * + repair Turbopack externals before the server esbuild pass.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function findPnpmPackage(namePrefix) {
  const pnpm = path.join(root, "node_modules", ".pnpm");
  if (!existsSync(pnpm)) {
    throw new Error(`Missing ${pnpm}`);
  }
  const match = readdirSync(pnpm).find((name) => name.startsWith(namePrefix));
  if (!match) {
    throw new Error(`No pnpm package matching ${namePrefix}`);
  }
  return path.join(pnpm, match, "node_modules");
}

function patchOnce(file, marker, find, replace) {
  if (!existsSync(file)) {
    throw new Error(`Missing OpenNext file to patch: ${file}`);
  }
  const before = readFileSync(file, "utf8");
  if (before.includes(marker)) {
    return false;
  }
  if (!before.includes(find)) {
    throw new Error(`Patch anchor not found in ${file}`);
  }
  writeFileSync(file, before.replace(find, replace), "utf8");
  return true;
}

const awsNodeModules = findPnpmPackage("@opennextjs+aws@");
const cfNodeModules = findPnpmPackage("@opennextjs+cloudflare@");
const copyTraced = path.join(awsNodeModules, "@opennextjs", "aws", "dist", "build", "copyTracedFiles.js");
const cfCreateBundle = path.join(
  cfNodeModules,
  "@opennextjs",
  "cloudflare",
  "dist",
  "cli",
  "build",
  "open-next",
  "createServerBundle.js",
);

const copyMarker = "KASHMIRILOOM_WIN_MATERIALIZE_COPY";
const copyFind = `        if (symlink) {
            try {
                symlinkSync(symlink, to);
            }
            catch (e) {
                if (e.code !== "EEXIST") {
                    throw e;
                }
            }
        }`;
const copyReplace = `        if (symlink) {
            // ${copyMarker}
            // On Windows, recreated SYMLINKDs make esbuild fail with Access Denied.
            if (process.platform === "win32") {
                const realFrom = realpathSync(from);
                const stats = statSync(realFrom);
                if (stats.isDirectory()) {
                    cpSync(realFrom, to, { recursive: true, dereference: true });
                }
                else {
                    copyFileAndMakeOwnerWritable(realFrom, to);
                }
            }
            else {
                try {
                    symlinkSync(symlink, to);
                }
                catch (e) {
                    if (e.code !== "EEXIST") {
                        throw e;
                    }
                }
            }
        }`;

const importFind =
  `import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, readlinkSync, statSync, symlinkSync, writeFileSync, } from "node:fs";`;
const importReplace =
  `import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, statSync, symlinkSync, writeFileSync, } from "node:fs";`;

const bundleMarker = "KASHMIRILOOM_WIN_MATERIALIZE_BEFORE_ESBUILD";
const materializeHook = `
    // ${bundleMarker}
    if (process.platform === "win32") {
        const { pathToFileURL } = await import("node:url");
        const materializeUrl = pathToFileURL(path.join(options.appPath, "scripts", "win-materialize-symlinks.mjs")).href;
        const { prepareWindowsOpenNextTree } = await import(materializeUrl);
        const result = prepareWindowsOpenNextTree(options.appPath, outputPath);
        logger.info(\`Windows OpenNext materialize: \${JSON.stringify(result)}\`);
    }
`;

const bundleFind = `    await buildHelper.esbuildAsync({
        entryPoints: [path.join(options.openNextDistDir, "adapters", "server-adapter.js")],`;
const bundleReplace = `${materializeHook}
    await buildHelper.esbuildAsync({
        entryPoints: [path.join(options.openNextDistDir, "adapters", "server-adapter.js")],`;

const importChanged = patchOnce(copyTraced, "realpathSync, statSync", importFind, importReplace);
const copyChanged = patchOnce(copyTraced, copyMarker, copyFind, copyReplace);
const bundleChanged = patchOnce(cfCreateBundle, bundleMarker, bundleFind, bundleReplace);

console.log(
  JSON.stringify({
    copyTraced,
    cfCreateBundle,
    importChanged,
    copyChanged,
    bundleChanged,
  }),
);
