/**
 * 锁目录与索引零污染（memory-write-file-lock 任务 3.4，spec R4）
 *
 * 验证：L2 记忆目录中存在 .lock 锁目录（活跃或残留）时，
 * ① rebuildIndex 索引产物不含锁目录条目；
 * ② scanMemoryDir 扫描结果不含锁目录条目；
 * ③ memory_index 查询输出不含锁目录条目。
 *
 * 隔离：全部用例走 L2 = {tmpRoot}/.pi/memory（真实 tmpdir 桩），
 * 不 mock fs、不触真实 L1（~/.pi/agent）与真实索引 MEMORY.md。
 * fake pi 捕获注册的 memory_index execute（先例：index-memory-index.test.ts）。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { rebuildIndex } from "../lib/writer";
import { scanMemoryDir } from "../lib/memory-parser";
import { setupTmpMemoryDir, type TmpMemoryDir } from "./helpers/tmp-memory-dir";
import { lockDirOf, plantStaleLock } from "./helpers/write-lock-fixtures";

let env: TmpMemoryDir;

beforeEach(() => {
	env = setupTmpMemoryDir("pi-memory-wl-idx-");
});

afterEach(() => {
	env.cleanup();
});

/** 在 L2 盘面预置两个残留锁目录：索引锁 + 目标锁，锁目录内各放一条垃圾条目文件 */
function plantJunkLocks(): { idxLock: string; targetLock: string } {
	const idxLock = lockDirOf(path.join(env.memoryDir, "MEMORY.md"));
	const targetLock = lockDirOf(path.join(env.memoryDir, "facet-x--tech-a.md.lock"));
	// 目标锁目录套在「不存在的假想目标」旁，仅作扫描面盘面噪音
	fs.mkdirSync(path.join(env.memoryDir, "facet-y--tech-b.md.lock"), {
		recursive: true,
	});
	fs.writeFileSync(
		path.join(env.memoryDir, "facet-y--tech-b.md.lock", "junk-entry.md"),
		"# Junk 标题\n",
		"utf-8",
	);
	plantStaleLock(idxLock);
	void targetLock;
	return { idxLock, targetLock: path.join(env.memoryDir, "facet-y--tech-b.md.lock") };
}

function seedLegitEntries(): void {
	env.createFile("alpha--tech-a.md", "# Alpha 主题\n内容正文。\n");
	env.createFile("beta--tech-b.md", "# Beta 主题\n内容正文。\n");
}

describe("锁目录与索引零污染（任务 3.4，spec R4）", () => {
	it("rebuildIndex 产物不含锁目录条目与锁目录内的垃圾条目", () => {
		seedLegitEntries();
		plantJunkLocks();
		const indexPath = path.join(env.memoryDir, "MEMORY.md");

		rebuildIndex(env.memoryDir, indexPath, "L2");

		const index = fs.readFileSync(indexPath, "utf-8");
		expect(index).not.toContain(".lock");
		expect(index).not.toContain("Junk");
		// 合法条目仍在（索引行 = 文件名 + 关键词列，无正文标题列）
		expect(index).toContain("alpha--tech-a.md");
		expect(index).toContain("beta--tech-b.md");
	});

	it("scanMemoryDir 扫描结果不含锁目录条目", () => {
		seedLegitEntries();
		plantJunkLocks();

		const entries = scanMemoryDir(env.memoryDir, "L2");

		const names = entries.map((e) => e.file);
		expect(names).toContain("alpha--tech-a.md");
		expect(names).toContain("beta--tech-b.md");
		expect(names.some((n) => n.includes(".lock"))).toBe(false);
		expect(names.some((n) => n.includes("junk"))).toBe(false);
	});

	it("memory_index 输出不含锁目录条目；索引锁沿取锁路径强删，无人取锁的目标锁存留", async () => {
		seedLegitEntries();
		const { idxLock, targetLock } = plantJunkLocks();

		// fake pi 捕获注册的 memory_index execute（模块级单例，只加载一次）
		const registerTool = vi.fn();
		const mod = await import("../index");
		mod.default({ registerTool, on: vi.fn(), registerCommand: vi.fn() } as any);
		const execute = registerTool.mock.calls.find(
			(c: any[]) => c[0].name === "memory_index",
		)![0].execute;

		const result = await execute("id", { scope: "L2" }, undefined, undefined, {
			cwd: env.tmpRoot,
		});
		const text = result.content[0].text;
		// 查询输出零污染（输出行 = topic 表格，非文件名形态）
		expect(text).not.toContain(".lock");
		expect(text).not.toContain("Junk");
		expect(text).toContain("| alpha | tech-a | ");
		// 索引锁：被 memory_index 取锁时沿取锁路径强删
		expect(fs.existsSync(idxLock)).toBe(false);
		// 目标锁：无人对其取锁 → 残留存留（不构成加害，扫描/索引零污染）
		expect(fs.existsSync(targetLock)).toBe(true);
		// 重建后的索引文件同样零污染
		const index = fs.readFileSync(path.join(env.memoryDir, "MEMORY.md"), "utf-8");
		expect(index).not.toContain(".lock");
		expect(index).toContain("alpha--tech-a.md");
	});
});
