import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/*
 * A stand-in for the `crontab` program, for tests and rehearsals only. It never
 * touches a real crontab: it keeps the "crontab" in crontab.txt beside the script
 * that started it (see crontab-stand-in.mjs), as bytes. mode.txt there selects:
 *   available       (default) crontab -l prints the file, or "no crontab for …"
 *   unavailable     refuses every call, as a host that does not allow crontab
 *   refuse-write    reads, but refuses to install a new crontab
 *   drop-write      reads, and reports success without saving (unconfirmed)
 *   hang            never answers
 * Each call is appended to calls.log as one JSON line: arguments, mode and the
 * names (never values) of the environment variables it received.
 */

const folder = dirname(process.argv[1]);
const file = join(folder, "crontab.txt");
const modeFile = join(folder, "mode.txt");
const mode = existsSync(modeFile) ? readFileSync(modeFile, "utf8").trim() || "available" : "available";
const args = process.argv.slice(2);
appendFileSync(join(folder, "calls.log"), `${JSON.stringify({ args, mode, env: Object.keys(process.env).sort() })}\n`);

const stop = (message, code = 1) => {
  process.stderr.write(message);
  process.exit(code);
};

if (mode === "hang") setInterval(() => undefined, 60_000);
else if (mode === "unavailable") stop("You (journey) are not allowed to use this program (crontab)\nSee crontab(1) for more information\n");
else if (args.length === 1 && args[0] === "-l") {
  if (!existsSync(file)) stop("no crontab for journey\n");
  else process.stdout.write(readFileSync(file));
} else if (args.length === 1 && args[0] === "-") {
  const chunks = [];
  process.stdin.on("data", (chunk) => chunks.push(chunk));
  process.stdin.on("end", () => {
    if (mode === "refuse-write") stop('"-":3: bad minute\nerrors in crontab file, can\'t install.\n');
    else if (mode !== "drop-write") writeFileSync(file, Buffer.concat(chunks));
  });
} else stop("usage: crontab [-l | -]\n");
