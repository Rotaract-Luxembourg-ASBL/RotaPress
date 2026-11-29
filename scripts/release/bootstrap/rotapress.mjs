// Operator commands of the RotaPress application folder: runs the commands of the
// release named in current.json (see scripts/release/cli.mjs for the list).
import { readFileSync } from "node:fs";

const { release } = JSON.parse(readFileSync(new URL("./current.json", import.meta.url), "utf8"));
if (!/^rotapress-[0-9A-Za-z.-]+-mariadb$/u.test(release ?? ""))
  throw new Error("current.json does not name a RotaPress release.");
await import(new URL(`./releases/${release}/rotapress.mjs`, import.meta.url).href);
