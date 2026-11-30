import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addToCrontab,
  blockLines,
  consentFor,
  cronLine,
  describeOutcome,
  findCrontab,
  inspectCrontab,
  jobsCommand,
  readAdded,
} from "../../scripts/release/crontab.mjs";
import { cronCommand, dataFiles } from "../../scripts/release/settings.mjs";
import { crontabStandIn } from "../release/crontab-stand-in.mjs";

/*
 * M10: RotaPress's scheduled tasks added to the hosting account's crontab with a
 * fake `crontab` (tests/release/fake-crontab.mjs) found on PATH, as on a host;
 * Windows, which has no crontab, uses the same stand-in through ROTAPRESS_CRONTAB.
 * Covers a missing or refusing crontab, unrelated lines kept byte for byte,
 * RotaPress lines that already exist (exactly or in another form), failures and
 * the owner's consent. Never touches a real crontab: PATH holds the stand-in only.
 */

type Task = { id: "jobs" | "update"; command: string };
let work: string;
let data: string;
let tasks: Task[];
let fake: ReturnType<typeof crontabStandIn>;
let env: Record<string, string>;

const unrelated = Buffer.concat([
  Buffer.from('SHELL="/bin/bash"\nMAILTO="club@example.org"\n# Nightly backup by another tool\n'),
  Buffer.from("30 2 * * * /usr/local/bin/backup --quiet\r\n"),
  Buffer.from([0x23, 0x20, 0xe9, 0xff, 0x0a]), // bytes that are not UTF-8
  Buffer.from("0 * * * * php /home/cpuser/public_html/wp-cron.php > /dev/null 2>&1"), // no final line break
]);

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), "rotapress-crontab-"));
  data = join(work, "rotapress-data");
  mkdirSync(data, { recursive: true });
  tasks = [
    { id: "jobs", command: jobsCommand(data) },
    { id: "update", command: `"${process.execPath}" "${join(work, "rotapress", "rotapress.mjs")}" update --scheduled --data "${data}"` },
  ];
  fake = crontabStandIn(join(work, "fake"));
  // As on a host: `crontab` found on PATH. Windows has no crontab: the same stand-in by its path.
  env = process.platform === "win32"
    ? { ROTAPRESS_CRONTAB: fake.command, PATH: join(work, "empty"), SECRET_SETTING: "never-passed" }
    : { PATH: fake.bin, HOME: work, DATABASE_URL: "mariadb://app:secret@127.0.0.1/club", SECRET_SETTING: "never-passed" };
});
afterEach(() => rmSync(work, { recursive: true, force: true }));

const inspect = (only?: ("jobs" | "update")[]) => inspectCrontab({ tasks, only, dataDirectory: data, env });
const add = (consent: { tasks: string[]; fingerprint: string } | null, only?: ("jobs" | "update")[]) =>
  addToCrontab({ tasks, only, consent, dataDirectory: data, by: "settings", env, now: Date.parse("2026-11-30T12:00:00.000Z") });
const block = (selected = tasks) => `${blockLines(selected, data).join("\n")}\n`;

describe("M10 scheduled tasks in the hosting account's crontab", () => {
  it("adds both tasks in one marked block to an empty crontab, once", async () => {
    expect(findCrontab(env)).toBe(process.platform === "win32" ? fake.command : join(fake.bin, "crontab"));
    const view = await inspect();
    expect(view).toMatchObject({ available: true, states: { jobs: "missing", update: "missing" } });
    if (!view.available) throw new Error("expected the stand-in");
    expect(view.lines).toEqual([`# BEGIN RotaPress scheduled tasks for ${data}`, `*/5 * * * * ${tasks[0]!.command}`,
      `*/5 * * * * ${tasks[1]!.command}`, `# END RotaPress scheduled tasks for ${data}`]);
    expect(view.consent).toEqual(consentFor(tasks));
    const result = await add(view.consent);
    expect(result).toMatchObject({ outcome: "added", added: ["jobs", "update"] });
    expect(describeOutcome(result)).toBe("RotaPress added the scheduled tasks to your hosting account's Cron Jobs and changed nothing else there.");
    expect(fake.read()?.toString()).toBe(block());
    expect(readAdded(data)).toEqual({ jobs: { addedAt: "2026-11-30T12:00:00.000Z", by: "settings" },
      update: { addedAt: "2026-11-30T12:00:00.000Z", by: "settings" } });
    // The same consent again adds nothing: never a duplicate.
    expect(await add(view.consent)).toMatchObject({ outcome: "nothing" });
    expect(await inspect()).toMatchObject({ states: { jobs: "listed", update: "listed" }, lines: [], consent: null });
    expect(fake.read()?.toString()).toBe(block());
    // Only the crontab program's own arguments; no settings in its environment.
    const calls = fake.calls();
    expect(calls.map((call) => call.args.join(" "))).toEqual(["-l", "-l", "-", "-l", "-l", "-l"]);
    for (const call of calls) expect(call.env.filter((name: string) => /DATABASE|SECRET/u.test(name))).toEqual([]);
  });

  it("keeps every unrelated line byte for byte", async () => {
    writeFileSync(fake.file, unrelated);
    const view = await inspect();
    if (!view.available) throw new Error("expected the stand-in");
    expect(await add(view.consent)).toMatchObject({ outcome: "added" });
    const after = fake.read()!;
    expect(after.subarray(0, unrelated.length).equals(unrelated)).toBe(true);
    // A line break ends the last unrelated line; then only the block follows.
    expect(after.subarray(unrelated.length).toString()).toBe(`\n${block()}`);
  });

  it("never adds a task again that Cron Jobs already lists, exactly or in another form", async () => {
    // The jobs task pasted in cPanel exactly; the update task with another schedule.
    const existing = `MAILTO=""\n${cronLine(tasks[0]!)}\n*/15 * * * * ${tasks[1]!.command}\n`;
    writeFileSync(fake.file, existing);
    expect(await inspect()).toMatchObject({ states: { jobs: "listed", update: "other" }, lines: [], consent: null });
    // A commented-out line or another command for this folder also counts as another form.
    writeFileSync(fake.file, `# ${cronLine(tasks[0]!)}\n*/5 * * * * /usr/bin/node /x/rotapress.mjs update --scheduled --data "${data}"\n`);
    expect(await inspect()).toMatchObject({ states: { jobs: "other", update: "other" }, consent: null });
    // Only the missing task is offered and added; the listed one is left as it is.
    writeFileSync(fake.file, existing.replace(/\*\/15.*\n/u, ""));
    const view = await inspect();
    expect(view).toMatchObject({ states: { jobs: "listed", update: "missing" }, consent: { tasks: ["update"] } });
    if (!view.available) throw new Error("expected the stand-in");
    expect(view.lines).toEqual(blockLines([tasks[1]!], data));
    expect(await add(view.consent)).toMatchObject({ outcome: "added", added: ["update"] });
    expect(fake.read()?.toString()).toBe(`MAILTO=""\n${cronLine(tasks[0]!)}\n${block([tasks[1]!])}`);
    // Another installation's lines (another data folder) do not count.
    const other = join(work, "other-data");
    expect((await inspectCrontab({ tasks: [{ id: "jobs", command: jobsCommand(other) }], dataDirectory: other, env }))).toMatchObject({
      states: { jobs: "missing" } });
  });

  it("explains a host without crontab, or one that refuses it, and changes nothing", async () => {
    const none = { PATH: join(work, "empty") };
    expect(findCrontab(none)).toBeNull();
    expect(findCrontab({ ROTAPRESS_CRONTAB: "relative/crontab.mjs" })).toBeNull();
    expect(await inspectCrontab({ tasks, dataDirectory: data, env: none })).toEqual({ available: false,
      reason: "This hosting account does not let RotaPress use crontab, the program behind cPanel's Cron Jobs.", detail: null });
    expect(await addToCrontab({ tasks, consent: consentFor(tasks), dataDirectory: data, by: "settings", env: none }))
      .toMatchObject({ outcome: "unavailable" });
    fake.setMode("unavailable");
    expect(await inspect()).toEqual({ available: false, reason: "Your hosting does not let RotaPress read the scheduled tasks from here.",
      detail: "You (journey) are not allowed to use this program (crontab)" });
    expect(await add(consentFor(tasks))).toMatchObject({ outcome: "unavailable" });
    expect(fake.read()).toBeNull();
    expect(readAdded(data)).toEqual({});
    expect(existsSync(join(data, "scheduled-tasks.lock"))).toBe(false);
  });

  it("reports a refused or unconfirmed change, and a crontab that does not answer", async () => {
    writeFileSync(fake.file, unrelated);
    fake.setMode("refuse-write");
    const refused = await add(consentFor(tasks));
    expect(refused).toEqual({ outcome: "failed", detail: '"-":3: bad minute' });
    expect(describeOutcome(refused)).toBe("Your hosting refused the change, so nothing was added.");
    expect(fake.read()!.equals(unrelated)).toBe(true);
    fake.setMode("drop-write");
    expect(await add(consentFor(tasks))).toEqual({ outcome: "unconfirmed", detail: null });
    expect(fake.read()!.equals(unrelated)).toBe(true);
    expect(readAdded(data)).toEqual({});
    fake.setMode("hang");
    expect(await inspect()).toMatchObject({ available: false, detail: "crontab did not answer within 10 seconds." });
  }, 30_000);

  it("adds only the lines the owner agreed to, and only RotaPress's own commands", async () => {
    // Agreed to the jobs task only: the update task is not added.
    expect(await add(consentFor([tasks[0]!]))).toMatchObject({ outcome: "added", added: ["jobs"] });
    expect(fake.read()?.toString()).toBe(block([tasks[0]!]));
    // A consent for lines that no longer match this installation's commands is refused.
    const stale = consentFor([{ id: "update", command: tasks[1]!.command.replace(process.execPath, "/opt/old/node") }]);
    expect(await add(stale)).toEqual({ outcome: "changed" });
    expect(await add({ tasks: ["update", "update"], fingerprint: consentFor([tasks[1]!]).fingerprint })).toEqual({ outcome: "changed" });
    expect(await add(null)).toEqual({ outcome: "changed" });
    // Only the tasks the caller still needs: a running update task is not added.
    expect(await add(consentFor([tasks[1]!]), ["jobs"])).toEqual({ outcome: "nothing" });
    expect(fake.read()?.toString()).toBe(block([tasks[0]!]));
    // Commands for another folder, or that cron would read differently, are never written.
    for (const command of [
      `"${process.execPath}" "${join(work, "rotapress", "rotapress.mjs")}" update --scheduled --data "${join(work, "elsewhere")}"`,
      `"${process.execPath}" "${join(work, "rotapress", "other.mjs")}" update --scheduled --data "${data}"`,
      `"${process.execPath}" "${join(work, "rotapress", "rotapress.mjs")}" update --scheduled --data "${data}"; rm -rf ~`,
    ]) {
      const odd = [tasks[0]!, { id: "update" as const, command }];
      expect(await inspectCrontab({ tasks: odd, dataDirectory: data, env })).toMatchObject({ available: false });
      expect(await addToCrontab({ tasks: odd, consent: consentFor(odd), dataDirectory: data, by: "settings", env }))
        .toMatchObject({ outcome: "unavailable" });
    }
    const percent = join(work, "100%");
    expect(await inspectCrontab({ tasks: [{ id: "jobs", command: jobsCommand(percent) }], dataDirectory: percent, env }))
      .toMatchObject({ available: false, reason: "This installation's folder names contain characters that cron cannot run safely." });
    expect(fake.read()?.toString()).toBe(block([tasks[0]!]));
  });

  it("makes one change at a time", async () => {
    writeFileSync(join(data, "scheduled-tasks.lock"), "1 2026-11-30T12:00:00.000Z\n");
    expect(await addToCrontab({ tasks, consent: consentFor(tasks), dataDirectory: data, by: "settings", env })).toEqual({ outcome: "busy" });
    expect(fake.read()).toBeNull();
    // A lock left by a stopped process expires after a minute.
    const twoMinutesAgo = new Date(Date.now() - 120_000);
    utimesSync(join(data, "scheduled-tasks.lock"), twoMinutesAgo, twoMinutesAgo);
    expect(await addToCrontab({ tasks, consent: consentFor(tasks), dataDirectory: data, by: "installer", env }))
      .toMatchObject({ outcome: "added" });
    expect(existsSync(join(data, "scheduled-tasks.lock"))).toBe(false);
    expect(Object.values(readAdded(data)).map((entry) => entry.by)).toEqual(["installer", "installer"]);
  });

  it("uses the jobs command the installer shows", () => {
    expect(jobsCommand(data)).toBe(cronCommand(dataFiles(data)));
    expect(readFileSync(fake.command, "utf8")).toContain("fake-crontab.mjs");
  });
});
