import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join, relative, resolve, sep } from "node:path";
import { signRelease } from "../../scripts/release/signing.mjs";

/*
 * A local stand-in for GitHub Releases, used by the updater tests (M08) and the
 * update rehearsal in release:check. It serves a folder on loopback with the same
 * address shape as `releases/latest/download/<asset>` and
 * `releases/download/<tag>/<asset>`: the signed manifest at the root and each
 * release's archive and checksum under its tag. Synthetic releases only.
 */

/** @returns {Promise<{ url: string, requests: string[], close: () => Promise<void> }>} */
export async function startReleaseFeed(folder) {
  const root = resolve(folder);
  const requests = [];
  const server = createServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url ?? "/", "http://127.0.0.1").pathname).replace(/^\/+/u, "");
    requests.push(path);
    const file = resolve(root, path);
    if ((file !== root && !file.startsWith(root + sep)) || !existsSync(file) || statSync(file).isDirectory()) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "content-type": "application/octet-stream", "content-length": statSync(file).size });
    createReadStream(file).pipe(response);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", () => done(undefined)));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return { url: `http://127.0.0.1:${port}/`, requests, close: () => new Promise((done) => server.close(() => done(undefined))) };
}

/**
 * Packs a release folder the way release:build does (rotapress/ with
 * current.json and releases/<name>/), signs it and publishes it as the feed's
 * latest release. The folder moves into the package for tar and back.
 * @returns {{ name: string, tag: string, archive: string }}
 */
export function publishRelease({ release, feed, privateKey }) {
  const manifest = JSON.parse(readFileSync(join(release, "RELEASE.json"), "utf8"));
  const tag = `v${manifest.version}`;
  const folder = join(feed, tag);
  mkdirSync(folder, { recursive: true });
  const packageFolder = join(feed, `.package-${manifest.name}`);
  const inside = join(packageFolder, "rotapress");
  mkdirSync(join(inside, "releases"), { recursive: true });
  writeFileSync(join(inside, "current.json"), `${JSON.stringify({ release: manifest.name })}\n`);
  renameSync(release, join(inside, "releases", manifest.name));
  const archive = join(folder, `${manifest.name}.tar.gz`);
  try {
    // Relative names: GNU tar reads a drive letter (c:) as a remote host.
    execFileSync("tar", ["-czf", relative(feed, archive).split(sep).join("/"), "-C", `.package-${manifest.name}`, "rotapress"],
      { cwd: feed, windowsHide: true });
  } finally {
    renameSync(join(inside, "releases", manifest.name), release);
    rmSync(packageFolder, { recursive: true, force: true });
  }
  const sha256 = createHash("sha256").update(readFileSync(archive)).digest("hex");
  writeFileSync(`${archive}.sha256`, `${sha256}  ${manifest.name}.tar.gz\n`);
  signRelease({ folder: release, archive, privateKey });
  renameSync(join(folder, "rotapress-mariadb-update.json"), join(feed, "rotapress-mariadb-update.json"));
  return { name: manifest.name, tag, archive };
}
