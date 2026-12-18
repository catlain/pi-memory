/** routing-state：R33 重启清零修复——session 级状态持久化/恢复/过期清理 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cursorOf, cursorSegment, loadRoutingState, purgeStaleStates, saveRoutingState } from "../lib/routing-state";
import { MemoryRouter } from "../lib/routing";
import { DEFAULTS } from "../lib/routing-config";

function tmpDir(): string {
	return mkdtempSync(join(tmpdir(), "routing-state-test-"));
}

describe("routing-state 持久化", () => {
	it("save/load 往返：状态原样恢复", () => {
		const dir = tmpDir();
		try {
			saveRoutingState("sid-a", { readPaths: ["/a.md", "/b.md"], prompted: ["mem--x"], ts: 1 }, dir);
			const st = loadRoutingState("sid-a", dir);
			expect(st?.readPaths).toEqual(["/a.md", "/b.md"]);
			expect(st?.prompted).toEqual(["mem--x"]);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("load 不存在的 sid → null；损坏 JSON → null", () => {
		const dir = tmpDir();
		try {
			expect(loadRoutingState("sid-none", dir)).toBeNull();
			writeFileSync(join(dir, "sid-bad.json"), "{broken");
			expect(loadRoutingState("sid-bad", dir)).toBeNull();
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("purgeStaleStates 清理超期文件，保留新鲜文件", () => {
		const dir = tmpDir();
		try {
			const old = 9 * 24 * 3600 * 1000; // 9 天前（超过 7 天默认限）
			saveRoutingState("sid-old", { readPaths: [], prompted: [], ts: Date.now() - old }, dir);
			saveRoutingState("sid-new", { readPaths: [], prompted: [], ts: Date.now() }, dir);
			purgeStaleStates(dir, 7 * 24 * 3600 * 1000);
			expect(loadRoutingState("sid-old", dir)).toBeNull();
			expect(loadRoutingState("sid-new", dir)).not.toBeNull();
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("游标状态 design D1", () => {
	const entry = (id: string, timestamp: string) => ({ id, timestamp });
	const entries = [
		entry("e1", "2026-12-18T10:00:00.000Z"),
		entry("e2", "2026-12-18T10:01:00.000Z"),
		entry("e3", "2026-12-18T10:02:00.000Z"),
	];

	it("游标缺失 → 自分支起点起算，首回合不跳过", () => {
		expect(cursorSegment(entries, undefined)).toEqual(entries);
	});

	it("旧状态文件无 cursor → load 不炸、缺失语义生效", () => {
		const dir = tmpDir();
		try {
			saveRoutingState("cursor-noc", { readPaths: [], prompted: [], ts: 1 }, dir);
			const st = loadRoutingState("cursor-noc", dir);
			expect(st?.cursor).toBeUndefined();
			expect(cursorSegment(entries, st?.cursor)).toEqual(entries);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("持久化恢复后未判定段继续：游标随状态文件往返", () => {
		const dir = tmpDir();
		try {
			const c = cursorOf(entries[1]); // 上次判定消费到 e2
			saveRoutingState("cursor-resume", { readPaths: [], prompted: [], ts: 1, cursor: c }, dir);
			const st = loadRoutingState("cursor-resume", dir);
			expect(st?.cursor).toEqual({ id: "e2", ts: Date.parse("2026-12-18T10:01:00.000Z") });
			// 恢复后追加 e4 → 未判定段 = e3、e4
			const after = [...entries, entry("e4", "2026-12-18T10:03:00.000Z")];
			expect(cursorSegment(after, st?.cursor)).toEqual([after[2], after[3]]);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("判定后游标推进到本段末条目：cursorOf 口径锁定、推进后无待判段", () => {
		const c = cursorOf(entries[2]);
		expect(c).toEqual({ id: "e3", ts: Date.parse("2026-12-18T10:02:00.000Z") });
		expect(cursorSegment(entries, c)).toEqual([]);
	});

	it("7 天清理不影响游标语义：purge 按顶层 ts 判期，cursor.ts 无关判期", () => {
		const dir = tmpDir();
		try {
			// 顶层 ts 新鲜、cursor.ts 早于 7 天限 → 不被清理，游标原样读回
			saveRoutingState("cursor-purge", { readPaths: [], prompted: [], ts: Date.now(), cursor: { id: "e1", ts: Date.parse("2020-01-01T00:00:00.000Z") } }, dir);
			purgeStaleStates(dir, 7 * 24 * 3600 * 1000);
			const st = loadRoutingState("cursor-purge", dir);
			expect(st?.cursor).toEqual({ id: "e1", ts: Date.parse("2020-01-01T00:00:00.000Z") });
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("MemoryRouter bindSession/persistState（R33）", () => {
	// bindSession 无 stateDir 时读真实 HOME 的 .pi/agent/logs（routing-state.ts STATE_DIR 默认值），
	// MemoryRouter(process.cwd()) 也以 cwd 为项目根 → 改显式临时目录（被测源码均接显式路径）。
	let tmpRoot: string;
	beforeAll(() => {
		tmpRoot = mkdtempSync(join(tmpdir(), "routing-router-test-"));
	});
	afterAll(() => {
		if (tmpRoot) rmSync(tmpRoot, { recursive: true, force: true });
	});

	it("未绑 sid 时 persistState no-op（不抛不写）", () => {
		const r = new MemoryRouter(tmpRoot, { ...DEFAULTS });
		expect(() => r.persistState()).not.toThrow();
	});

	it("恢复语义：load 失败（stateDir 无此 sid）→ 集合为空", () => {
		const r = new MemoryRouter(tmpRoot, { ...DEFAULTS });
		r.bindSession("sid-nonexistent-xyz", join(tmpRoot, "state-empty"));
		expect(r.readTracker.snapshot()).toEqual([]);
		expect(r.prompted.snapshot()).toEqual([]);
	});

	it("幂等：同 sid 重复 bind 不重复恢复", () => {
		const r = new MemoryRouter(tmpRoot, { ...DEFAULTS });
		r.bindSession("sid-idem", join(tmpRoot, "state-idem"));
		r.bindSession("sid-idem", join(tmpRoot, "state-idem"));
		expect(r.prompted.size).toBe(0);
	});

	it("正路径：bindSession(stateDir) 恢复已读/已推（R33 主场景）", () => {
		const dir = tmpDir();
		try {
			saveRoutingState("sid-restore", { readPaths: ["/mem/x.md"], prompted: ["a--k1,k2"], ts: 1 }, dir);
			const r = new MemoryRouter(tmpRoot, { ...DEFAULTS });
			r.bindSession("sid-restore", dir);
			expect(r.readTracker.hasRead("/mem/x.md")).toBe(true);
			expect(r.prompted.has("a--k1,k2")).toBe(true);
			// 状态变更后 persistState 写回同目录
			r.readTracker.recordRead("read", { path: "/mem/y.md" }, false);
			r.persistState();
			const st = loadRoutingState("sid-restore", dir);
			expect(st?.readPaths).toContain("mem/y.md");
			expect(st?.prompted).toContain("a--k1,k2");
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
