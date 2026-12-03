import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { posix, resolve, relative } from "node:path";
import { pathToFileURL } from "node:url";
import {
  operationCatalogue,
  operations,
  contractVersion,
} from "../src/integrations/automation/catalogue";
import { openApiDocument } from "../src/integrations/automation/openapi";
import {
  automationPrompts,
  renderAutomationPrompt,
} from "../src/integrations/automation/prompts";

type Coverage = Record<string, { operations: string[]; manual: string }>;
// One block per domain keeps unrelated domains apart by unchanged lines, so two
// pull requests that touch different domains merge without a conflict here.
type Receipt = {
  version: string;
  domains: Record<string, { operations: string; source: string }>;
  shared: string;
};

const root = process.cwd();
const coveragePath = "docs/development/automation-coverage.json";
const lockPath = "docs/development/automation-contract.json";
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");

async function files(directory: string): Promise<string[]> {
  const items = await readdir(directory, { withFileTypes: true });
  return (
    await Promise.all(
      items.map((item) =>
        item.isDirectory()
          ? files(resolve(directory, item.name))
          : [resolve(directory, item.name)],
      ),
    )
  ).flat();
}

const sourceFiles = async (directory: string) =>
  (await files(resolve(root, "src", directory))).map((path) =>
    relative(root, path).replaceAll("\\", "/"),
  );

// Module paths a file imports, without extension.
const imports = (path: string, text: string) =>
  [...text.matchAll(/\b(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map(
    ([, name]) =>
      name.startsWith("@/")
        ? `src/${name.slice(2)}`
        : name.startsWith(".")
          ? posix.join(posix.dirname(path), name)
          : name,
  );

// Automation code that serves one domain's operations only (its operation modules
// and the helpers only they import) is that domain's source. An API change to one
// domain then leaves integrations/automation, the shared transport, alone.
async function automationOwners(coverage: Coverage) {
  const owners = new Map<string, string>();
  const automation = (await sourceFiles("integrations/automation")).filter(
    (path) => /\.tsx?$/.test(path),
  );
  for (const path of automation) {
    if (!path.endsWith("_operations.ts")) continue;
    const exported: Record<string, unknown> = await import(
      pathToFileURL(resolve(root, path)).href
    );
    const names = operations
      .filter((operation) =>
        Object.values(exported).some(
          (value) => Array.isArray(value) && value.includes(operation),
        ),
      )
      .map((operation) => operation.name);
    const domains = Object.keys(coverage).filter((domain) =>
      coverage[domain].operations.some((name) => names.includes(name)),
    );
    if (domains.length === 1) owners.set(path, domains[0]);
  }
  const graph = new Map<string, string[]>();
  for (const path of await sourceFiles(""))
    if (/\.tsx?$/.test(path))
      graph.set(
        path,
        imports(path, await readFile(resolve(root, path), "utf8")),
      );
  for (let changed = true; changed;) {
    changed = false;
    for (const path of automation.filter((path) => !owners.has(path))) {
      const name = path.replace(/\.tsx?$/, "").replace(/\/index$/, "");
      const users = [...graph].filter(([, list]) => list.includes(name));
      const domains = new Set(users.map(([user]) => owners.get(user)));
      const [domain] = domains;
      if (!users.length || domains.size !== 1 || !domain) continue;
      owners.set(path, domain);
      changed = true;
    }
  }
  return owners;
}

// Files in ui/ folders are presentation: they reach data only through routes and
// services, which stay fingerprinted. A server action directive keeps a file in.
async function fingerprint(
  domain: string,
  owners: ReadonlyMap<string, string>,
) {
  const paths = [
    ...(await sourceFiles(domain)).filter((path) => !owners.has(path)),
    ...[...owners].filter(([, owner]) => owner === domain).map(([p]) => p),
  ]
    .filter((path) => /\.(ts|tsx|css|json)$/.test(path))
    .sort();
  const content = [];
  for (const path of paths) {
    const text = (await readFile(resolve(root, path), "utf8")).replaceAll(
      "\r\n",
      "\n",
    );
    if (/(^|\/)ui\//.test(path) && !/^\s*["']use server["']/m.test(text))
      continue;
    content.push(`${path}\n${text}`);
  }
  return hash(content.join("\n"));
}

// Attributes each operation's catalogue entry, OpenAPI method and schemas to it;
// prompts and every other part of the document form the shared remainder.
function apiSurface() {
  const document = openApiDocument();
  const schemas: Record<string, unknown> = document.components.schemas;
  const catalogue = new Map(
    operationCatalogue().map((entry) => [entry.name, entry]),
  );
  const surface = new Map<string, unknown>();
  for (const operation of operations) {
    const path = `/api/v1${operation.path}`;
    const method = operation.method.toLowerCase();
    const input = `${operation.name}_input`;
    const response = `${operation.name}_response`;
    surface.set(operation.name, {
      catalogue: catalogue.get(operation.name),
      openapi: document.paths[path]?.[method],
      input: schemas[input],
      response: schemas[response],
    });
    delete document.paths[path]?.[method];
    delete schemas[input];
    delete schemas[response];
    if (!Object.keys(document.paths[path] ?? {}).length)
      delete document.paths[path];
  }
  const shared = hash(
    JSON.stringify({
      openapi: { ...document, info: { ...document.info, version: undefined } },
      prompts: automationPrompts,
      promptText: automationPrompts.map(({ name }) =>
        renderAutomationPrompt(
          name,
          name === "adapt_reference_website"
            ? { sourceUrl: "https://www.rotary.org/" }
            : name === "review_page_design"
              ? { pageId: "11111111-1111-4111-8111-111111111111" }
              : { brief: "Prepare verified private content for review." },
        ),
      ),
    }),
  );
  return { surface, shared };
}

function validate(coverage: Coverage, discovered: string[]) {
  for (const domain of discovered)
    if (!coverage[domain])
      throw new Error(
        `Declare API/MCP coverage or a manual-only reason for ${domain}.`,
      );
  const names = operations.map((o) => o.name);
  for (const op of operations) {
    if (!op.input.safeParse(op.example).success)
      throw new Error(
        `Update the request example for ${op.name}; it no longer matches the input schema.`,
      );
  }
  if (
    new Set(names).size !== names.length ||
    new Set(operations.map((o) => `${o.method} ${o.path}`)).size !==
      operations.length
  )
    throw new Error(
      "Automation operation names and HTTP method/path pairs must be unique.",
    );
  for (const [domain, policy] of Object.entries(coverage)) {
    if (!policy.manual.trim())
      throw new Error(`Explain the manual boundary for ${domain}.`);
    for (const name of policy.operations)
      if (!names.includes(name))
        throw new Error(`Unknown operation ${name} in ${domain}.`);
  }
  const covered = Object.values(coverage).flatMap((p) => p.operations);
  for (const name of names)
    if (!covered.includes(name))
      throw new Error(`Declare feature coverage for ${name}.`);
}

function differences(expected: Partial<Receipt>, current: Receipt) {
  const changed = [];
  if (expected.version !== current.version) changed.push("contract version");
  const domains = new Set([
    ...Object.keys(expected.domains ?? {}),
    ...Object.keys(current.domains),
  ]);
  for (const domain of [...domains].sort()) {
    const before = expected.domains?.[domain];
    const after = current.domains[domain];
    for (const part of ["operations", "source"] as const)
      if (before?.[part] !== after?.[part]) changed.push(`${domain} ${part}`);
  }
  if (expected.shared !== current.shared)
    changed.push("shared prompts and OpenAPI");
  return changed;
}

async function main() {
  const coverage: Coverage = JSON.parse(await readFile(coveragePath, "utf8"));
  const discovered = [];
  for (const parent of ["features", "integrations"]) {
    for (const entry of await readdir(resolve(root, "src", parent), {
      withFileTypes: true,
    }))
      if (entry.isDirectory()) discovered.push(`${parent}/${entry.name}`);
  }
  validate(coverage, discovered);
  const { surface, shared } = apiSurface();
  const owners = await automationOwners(coverage);
  const current: Receipt = {
    version: contractVersion,
    domains: Object.fromEntries(
      await Promise.all(
        Object.keys(coverage)
          .sort()
          .map(async (domain) => [
            domain,
            {
              operations: hash(
                JSON.stringify(
                  [...coverage[domain].operations]
                    .sort()
                    .map((name) => surface.get(name)),
                ),
              ),
              source: await fingerprint(domain, owners),
            },
          ]),
      ),
    ),
    shared,
  };
  if (process.argv.includes("--write")) {
    await writeFile(lockPath, `${JSON.stringify(current, null, 2)}\n`);
    console.log(
      "Recorded the reviewed API/MCP contract. Review this diff together with schemas, prompts, coverage and tests.",
    );
  } else {
    const expected: Partial<Receipt> = JSON.parse(
      await readFile(lockPath, "utf8"),
    );
    if (JSON.stringify(expected) !== JSON.stringify(current)) {
      const changed = differences(expected, current);
      throw new Error(
        `API/MCP review required: ${changed.join(", ") || "receipt format"}. Update operations, prompts, tests and coverage as needed, then run api:record. Do not record without reviewing the change.`,
      );
    }
    console.log(
      `API/MCP contract passed: ${operations.length} shared operations; ${Object.keys(coverage).length} reviewed domains.`,
    );
  }
}
main().catch((error: unknown) => {
  console.error(
    error instanceof Error ? error.message : "API/MCP contract check failed.",
  );
  process.exitCode = 1;
});
