import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { type TestContext, test } from "node:test";
import { changeId, MemoryDesk } from "./desk.ts";
import { exportSnapshot } from "./export-sqlite.ts";
import { Conflict, Store } from "./store.ts";
import { documents, withVault } from "./vault.ts";

function setup(t: TestContext) {
	const root = mkdtempSync(join(tmpdir(), "vault-test-"));
	t.after(() => rmSync(root, { recursive: true }));
	const base = join(root, "kavii-memory-61");
	const dir = `${base}.private`;
	return {
		root,
		dir,
		path: join(dir, "Memory.md"),
		legacy: `${base}.sqlite`,
		run: <T>(fn: (s: Store) => T) => withVault(root, "a", fn),
	};
}
test("first access imports SQLite once, retains revisions and archived state and leaves the original untouched", (t) => {
	const { legacy, run, path, dir, root } = setup(t);
	const old = new Store(legacy);
	const a = old.add("mint", "Day", "first");
	old.save({ ...a, summary: "Night", details: "later" });
	const archived = old.add("", "Hidden", "");
	old.revise("", { id: archived.id, revision: 1, reason: "obsolete", scope: "global" }, "session");
	const history = old.history(a.id);
	old.db.exec("DROP TABLE pending; DROP TABLE resolved;");
	old.db.close();
	const bytes = readFileSync(legacy);
	run((s) => {
		assert.deepEqual(s.history(a.id), history);
		assert.equal(s.history(archived.id)[0].archived, true);
		assert.doesNotMatch(s.prompt("mint"), /Hidden|Day/);
		s.remove(a.id, 2);
	});
	assert.equal(statSync(dir).mode & 0o777, 0o700);
	assert.equal(statSync(path).mode & 0o777, 0o600);
	const backup = new DatabaseSync(join(dir, "backup.sqlite"), { readOnly: true });
	assert.equal(backup.prepare("SELECT count(*) AS n FROM notes").get()?.n, 2);
	backup.close();
	run((s) => {
		assert.deepEqual(s.history(a.id), []);
		assert.equal(s.prompt("mint"), "");
	});
	assert.deepEqual(readFileSync(legacy), bytes);
	assert.deepEqual(
		withVault(root, "b", (s) => s.history(archived.id)),
		[],
	);
	rmSync(path);
	assert.throws(() => run((s) => s.list("mint")), /Missing/);
});
test("offline topic review, settlement, revision checks, pin, forget and undo persist across rebuilds", (t) => {
	t.mock.method(globalThis, "fetch", () => {
		throw Error("unexpected network");
	});
	const { run } = setup(t);
	const args = { scope: "global", summary: "Friday", details: "old", topic: "digest" } as const;
	const id = run((s) => s.learn("", args, "one")).id;
	run((s) => assert.throws(() => s.learn("", { ...args, summary: "Monday", details: "new" }, "two"), Conflict));
	const settled = run((s) => {
		const d = new MemoryDesk(s);
		assert.equal(s.prompt(""), "");
		assert.equal(d.questions.length, 1);
		return d.settle(d.questions[0].id, "second", "");
	});
	const pinned = run((s) => {
		assert.equal(s.read("", id).details, "new");
		assert.equal(new MemoryDesk(s).questions.length, 0);
		return new MemoryDesk(s).edit(changeId(settled), "pin");
	});
	const gone = run((s) => {
		assert.throws(() => new MemoryDesk(s).edit(changeId(settled), "forget"));
		return new MemoryDesk(s).edit(changeId(pinned), "forget");
	});
	run((s) => {
		assert.equal(s.prompt(""), "");
		new MemoryDesk(s).edit(changeId(gone), "undo");
	});
	run((s) => {
		assert.equal(s.read("", id).pinned, true);
		assert.match(s.prompt(""), /Monday/);
		assert.doesNotMatch(s.prompt(""), /Friday/);
	});
});
test("correction beats repeated reads in crowded recall; relevant project details never enter the prompt", (t) => {
	const { run } = setup(t);
	run((s) => {
		const a = s.add("mint", "Use green", "amethyst");
		s.save({ ...a, summary: "Use purple", details: "amethyst" });
		const b = s.add("mint", "Stale green", "");
		for (let i = 0; i < 150; i++) s.add("mint", `Filler ${i} ${"x".repeat(100)}`, "");
		for (let i = 0; i < 50; i++) s.access("mint", b.id);
		const prompt = s.prompt("mint", "how about amethyst");
		assert.match(prompt, /Use purple/);
		assert.doesNotMatch(prompt, /amethyst|Stale green|Use green/);
		assert.equal(s.pick("tea", "amethyst").length, 0);
		assert.equal(s.list("mint", "purple")[0]?.id, a.id);
	});
});
test("only opted-in Markdown passages, with provenance; reject symlinks and damaged ledgers", (t) => {
	const { run, dir, root, path } = setup(t);
	run((s) => s.add("", "safe", ""));
	const outside = join(root, "other.md");
	writeFileSync(outside, "unrelated");
	const doc = join(dir, "Documents.md");
	assert.deepEqual(documents(root, "a", "unrelated"), []);
	symlinkSync(outside, doc);
	assert.throws(() => documents(root, "a", "unrelated"), /Unsafe/);
	rmSync(doc);
	writeFileSync(doc, "# Tea\nAssam harvest in April");
	assert.deepEqual(documents(root, "a", "harvest"), [
		{ file: "Documents.md", line: 2, text: "Assam harvest in April" },
	]);
	writeFileSync(path, "truncated");
	assert.throws(() => run((s) => s.prompt("")));
	rmSync(path);
	symlinkSync(outside, path);
	assert.throws(() => run((s) => s.prompt("")), /Unsafe/);
	symlinkSync(dir, join(root, "kavii-memory-62.private"));
	assert.throws(() => withVault(root, "b", (s) => s.prompt("")), /Unsafe/);
});

test("offline rollback exports current notes and versions, never resurrects forgotten notes or overwrites a database", (t) => {
	const { run, path, root } = setup(t);
	const dest = join(root, "fresh.sqlite");
	const id = run((s) => {
		const e = s.add("", "old", "first");
		s.save({ ...e, summary: "new", details: "second" });
		new MemoryDesk(s).edit(`${e.id}_2`, "forget");
		return e.id;
	});
	exportSnapshot(path, dest);
	assert.throws(() => exportSnapshot(path, dest));
	const s = new Store(dest);
	try {
		assert.equal(s.prompt(""), "");
		assert.equal(s.history(id).length, 3);
		assert.equal(s.history(id)[1].details, "second");
	} finally {
		s.db.close();
	}
});

test("usage survives import, independent calls and SQLite export without changing content or order", (t) => {
	const { run, legacy, path, root } = setup(t);
	const old = new Store(legacy);
	const { id } = old.add("", "First", "One");
	old.add("", "Second", "Two");
	old.access("", id);
	const before = old.prompt("");
	const history = old.history(id);
	old.db.exec("DROP TABLE pending; DROP TABLE resolved;");
	old.db.close();
	const usage = (s: Store) => s.db.prepare("SELECT access_count,last_accessed_at FROM accesses WHERE id=?").get(id);
	assert.equal(run(usage)?.access_count, 1);
	run((s) => s.access("", id));
	run((s) => s.access("", id));
	const stats = run(usage);
	assert.equal(stats?.access_count, 3);
	assert.ok(Number(stats?.last_accessed_at) >= history[0].updated);
	run((s) => {
		assert.equal(s.prompt(""), before);
		assert.deepEqual(s.history(id), history);
	});
	const dest = join(root, "stats.sqlite");
	exportSnapshot(path, dest);
	const restored = new Store(dest);
	try {
		assert.deepEqual(usage(restored), stats);
		assert.deepEqual(restored.history(id), history);
	} finally {
		restored.db.close();
	}
});

test("pending claims block agent reads, confirmation, archive and undo; only an explicit correction or settlement resolves", (t) => {
	const { run } = setup(t);
	const args = { scope: "global", summary: "Node 18", topic: "node", details: "" } as const;
	const { id } = run((s) => s.learn("", args, "one"));
	run((s) => assert.throws(() => s.learn("", { ...args, summary: "Node 26" }, "two"), Conflict));
	const check = () =>
		run((s) => {
			assert.equal(s.prompt(""), "");
			assert.deepEqual(s.list("", "Node"), []);
			assert.throws(() => s.access("", id), /Unresolved/);
			assert.throws(() => s.agentHistory("", id), /Unresolved/);
			assert.equal(new MemoryDesk(s).questions.length, 1);
			assert.equal(s.db.prepare("SELECT count(*) n FROM accesses").get()?.n, 0);
		});
	check();
	for (const action of ["confirm", "forget", "undo"] as const)
		assert.throws(() => run((s) => new MemoryDesk(s).edit(`${id}_1`, action)), /Unresolved/);
	run((s) => new MemoryDesk(s).edit(`${id}_1`, "pin"));
	check();
	run((s) => new MemoryDesk(s).edit(`${id}_2`, "pin"));
	check();
	const update = { ...args, id, revision: 3, reason: "Verified correction" };
	assert.throws(() => run((s) => s.revise("", update, "three")), /Unresolved/);
	run((s) => s.revise("", { ...update, summary: "Node 26" }, "three"));
	run((s) => {
		assert.equal(s.access("", id).summary, "Node 26");
		assert.match(s.prompt(""), /Node 26/);
		assert.equal(new MemoryDesk(s).questions.length, 0);
	});
});

test("pin, undo and undoing confirmation do not refresh the age or attribution of an old claim", (t) => {
	const { run } = setup(t);
	const old = Date.now() - 86400000 * 80;
	const { id } = run((s) => {
		const clock = t.mock.method(Date, "now", () => old);
		try {
			return s.learn("", { scope: "global", summary: "Old claim", details: "" }, "original");
		} finally {
			clock.mock.restore();
		}
	});
	const line = () => run((s) => new MemoryDesk(s).notes[0].lines[0]);
	const first = line();
	assert.equal(first.date, new Date(old).toLocaleDateString("sv"));
	for (const [i, action] of (["pin", "undo", "confirm", "undo"] as const).entries()) {
		run((s) => new MemoryDesk(s).edit(`${id}_${i + 1}`, action));
		if (action === "confirm") assert.notEqual(line().date, first.date);
		else {
			assert.equal(line().date, first.date);
			assert.equal(line().source, first.source);
		}
	}
});

test("confirmed deletion purges active usage, history, pending and resolved rows; stale confirmation fails", (t) => {
	const { run, path, legacy } = setup(t);
	const args = { scope: "global", topic: "tea", summary: "Assam", details: "historic" } as const;
	const original = new Store(legacy);
	const { id } = original.learn("", args, "one");
	original.access("", id);
	original.db.close();
	const conflict = (summary: string) =>
		run((s) => assert.throws(() => s.learn("", { ...args, summary }, "two"), Conflict));
	conflict("Darjeeling");
	run((s) => new MemoryDesk(s).settle(`${id}_1`, "second", ""));
	conflict("Ceylon");
	assert.throws(() => run((s) => s.remove(id, 2)), /Conflict state changed/);
	assert.throws(() => run((s) => s.remove(id, 1, true)), /changed/);
	run((s) => s.remove(id, 2, true));
	run((s) => {
		assert.deepEqual(s.history(id), []);
		for (const table of ["notes", "versions", "pending", "resolved", "accesses", "words"])
			assert.equal(s.db.prepare(`SELECT count(*) n FROM ${table}`).get()?.n, 0, table);
	});
	assert.doesNotMatch(readFileSync(path, "utf8"), /Assam|Darjeeling|Ceylon|historic/);
	const archived = run((s) => s.add("", "archive me", "details"));
	run((s) => new MemoryDesk(s).edit(changeId(archived), "forget"));
	run((s) => {
		assert.equal(s.history(archived.id).length, 2);
		s.remove(archived.id, 2);
	});
	run((s) => assert.deepEqual(s.history(archived.id), []));
});

test("colliding bot labels keep distinct groups, pins, history and disputed topics after reopening", (t) => {
	const { run } = setup(t);
	const a = "bot:first-12345678",
		b = "bot:second-12345678";
	const places = [a, b, "project"].map((id) => ({ id, name: "Bot · Scout · 12345678" }));
	const args = { scope: "project", topic: "route", summary: "Follow the river", details: "" } as const;
	const line = run((s) => s.learn(a, args, "first"));
	run((s) => s.learn(b, args, "second"));
	run((s) => s.add("project", "Take the bus", ""));
	run((s) => new MemoryDesk(s, places).edit(changeId(line), "pin"));
	run((s) => assert.throws(() => s.learn(b, { ...args, summary: "Follow the ridge" }, "third"), Conflict));
	run((s) => {
		const desk = new MemoryDesk(s, places);
		assert.equal(new Set(desk.notes.map((n) => n.title)).size, 4);
		assert.equal(desk.questions[0].note, desk.notes.find((n) => desk.project(n.file) === b)?.title);
		assert.match(s.prompt(a), /pinned.*Follow the river/);
		assert.doesNotMatch(s.prompt(b), /river|ridge/);
		assert.equal(s.agentHistory(a, line.id).length, 2);
	});
});
