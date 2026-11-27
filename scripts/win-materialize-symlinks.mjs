import {
  copyFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

/**
 * OpenNext on Windows leaves pnpm directory symlinks that Node/esbuild cannot follow (EPERM).
 * Replace them with real copies before esbuild runs.
 */
export function materializeSymlinks(root) {
  const stack = [root];
  let fixed = 0;
  while (stack.length > 0) {
    const current = stack.pop();
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      let stat;
      try {
        stat = lstatSync(full);
      } catch {
        continue;
      }
      if (stat.isSymbolicLink()) {
        let target;
        try {
          target = realpathSync(full);
        } catch {
          try {
            const link = readlinkSync(full);
            target = path.resolve(path.dirname(full), link);
          } catch {
            continue;
          }
        }
        rmSync(full, { force: true, recursive: true });
        try {
          const targetStat = lstatSync(target);
          if (targetStat.isDirectory()) {
            mkdirSync(full, { recursive: true });
            cpSync(target, full, { recursive: true, dereference: true });
          } else {
            mkdirSync(path.dirname(full), { recursive: true });
            copyFileSync(target, full);
          }
          fixed += 1;
        } catch {
          // Skip unreadable targets; esbuild will surface remaining issues.
        }
        continue;
      }
      if (stat.isDirectory()) {
        stack.push(full);
      }
    }
  }
  return fixed;
}

function copyPackageTree(fromDir, toDir) {
  mkdirSync(path.dirname(toDir), { recursive: true });
  rmSync(toDir, { force: true, recursive: true });
  cpSync(fromDir, toDir, { recursive: true, dereference: true });
}

function findDependencyRoot(depName, fromPkgDir, appRequire) {
  const local = path.join(fromPkgDir, "node_modules", ...depName.split("/"));
  if (existsSync(path.join(local, "package.json"))) {
    return local;
  }
  const sibling = path.join(path.dirname(fromPkgDir), ...depName.split("/"));
  if (existsSync(path.join(sibling, "package.json"))) {
    return sibling;
  }
  try {
    const resolved = appRequire.resolve(depName);
    let dir = path.dirname(resolved);
    while (dir !== path.dirname(dir)) {
      const pkgFile = path.join(dir, "package.json");
      if (existsSync(pkgFile)) {
        try {
          const pkg = JSON.parse(readFileSync(pkgFile, "utf8"));
          if (pkg.name === depName) {
            return dir;
          }
        } catch {
          // keep walking
        }
      }
      // pnpm: .../node_modules/<dep>
      const base = path.basename(dir);
      const parent = path.basename(path.dirname(dir));
      if (base === depName || `${parent}/${base}` === depName) {
        if (existsSync(pkgFile)) return dir;
      }
      dir = path.dirname(dir);
    }
  } catch {
    // fall through
  }
  return null;
}

function installDeclaredDeps(appRequire, pkgDir, seen) {
  const pkgJsonPath = path.join(pkgDir, "package.json");
  if (!existsSync(pkgJsonPath)) {
    return 0;
  }
  let pkg;
  try {
    pkg = JSON.parse(readFileSync(pkgJsonPath, "utf8"));
  } catch {
    return 0;
  }
  const realKey = (() => {
    try {
      return realpathSync(pkgDir);
    } catch {
      return pkgDir;
    }
  })();
  if (seen.has(realKey)) {
    return 0;
  }
  seen.add(realKey);
  let searchFrom = pkgDir;
  if (pkg.name) {
    try {
      searchFrom = path.dirname(appRequire.resolve(`${pkg.name}/package.json`));
    } catch {
      // Turbopack hashed copies still use their own folder when the name is not resolvable.
    }
  }
  let repaired = 0;
  const deps = {
    ...(pkg.dependencies ?? {}),
    ...(pkg.optionalDependencies ?? {}),
  };
  for (const depName of Object.keys(deps)) {
    if (depName === "sharp" || depName.startsWith("@img/")) {
      continue;
    }
    const depRoot = findDependencyRoot(depName, searchFrom, appRequire);
    if (!depRoot) continue;
    const dest = path.join(pkgDir, "node_modules", ...depName.split("/"));
    try {
      copyPackageTree(depRoot, dest);
      repaired += 1;
      repaired += installDeclaredDeps(appRequire, dest, seen);
    } catch {
      // Leave missing deps for esbuild to report.
    }
  }
  return repaired;
}

/**
 * Turbopack externals land in `.next/node_modules/<name>-<hash>` without dependency trees
 * once Windows materializes away pnpm links. Re-copy declared dependencies from the app.
 */
export function repairTurbopackExternals(appPath, serverFunctionDir) {
  const nextModules = path.join(serverFunctionDir, ".next", "node_modules");
  const defaultModules = path.join(serverFunctionDir, "node_modules");
  const appRequire = createRequire(path.join(appPath, "package.json"));
  const seen = new Set();
  let repaired = 0;
  for (const modulesDir of [nextModules, defaultModules]) {
    if (!existsSync(modulesDir)) continue;
    for (const entry of readdirSync(modulesDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      const pkgDir = path.join(modulesDir, entry.name);
      // Turbopack hashed packages and normal package roots both have package.json.
      if (!existsSync(path.join(pkgDir, "package.json"))) {
        // pnpm virtual store style: node_modules/.pnpm/<pkg>/node_modules/<name>
        continue;
      }
      repaired += installDeclaredDeps(appRequire, pkgDir, seen);
    }
  }

  // Next.js itself needs styled-jsx / @swc/helpers beside its package.
  try {
    const nextPkg = appRequire.resolve("next/package.json");
    const nextRoot = path.dirname(nextPkg);
    const nextDestCandidates = [path.join(serverFunctionDir, "node_modules", "next")];
    const pnpmDir = path.join(serverFunctionDir, "node_modules", ".pnpm");
    if (existsSync(pnpmDir)) {
      for (const entry of readdirSync(pnpmDir, { withFileTypes: true })) {
        if (entry.isDirectory() && entry.name.startsWith("next@")) {
          nextDestCandidates.push(path.join(pnpmDir, entry.name, "node_modules", "next"));
        }
      }
    }
    for (const nextDest of nextDestCandidates) {
      if (!existsSync(nextDest)) continue;
      repaired += installDeclaredDeps(appRequire, nextDest, seen);
      for (const depName of ["styled-jsx", "@swc/helpers", "client-only", "server-only"]) {
        const depRoot = findDependencyRoot(depName, nextRoot, appRequire);
        if (!depRoot) continue;
        const dest = path.join(nextDest, "node_modules", ...depName.split("/"));
        try {
          copyPackageTree(depRoot, dest);
          repaired += 1;
          repaired += installDeclaredDeps(appRequire, dest, seen);
        } catch {
          // continue
        }
        // styled-jsx also resolves client-only from its own node_modules
        if (depName === "styled-jsx") {
          const clientOnly = findDependencyRoot("client-only", depRoot, appRequire);
          if (clientOnly) {
            try {
              copyPackageTree(clientOnly, path.join(dest, "node_modules", "client-only"));
              repaired += 1;
            } catch {
              // continue
            }
          }
        }
      }
    }
  } catch {
    // next not resolvable
  }

  return repaired;
}

export function prepareWindowsOpenNextTree(appPath, serverFunctionDir) {
  const materialized = materializeSymlinks(serverFunctionDir);
  const repaired = repairTurbopackExternals(appPath, serverFunctionDir);
  return { materialized, repaired };
}

const invoked = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invoked) {
  const root = process.argv[2];
  const appPath = process.argv[3] ?? process.cwd();
  if (!root) {
    console.error("Usage: node scripts/win-materialize-symlinks.mjs <server-function-dir> [appPath]");
    process.exit(1);
  }
  console.log(JSON.stringify(prepareWindowsOpenNextTree(appPath, root)));
}
