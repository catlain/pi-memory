/**
 * 查询面无反向边 + 重建超时跳过披露（memory-write-file-lock 任务 3.7，spec R2/R3）
 *
 * 验证点：
 * ① 无反向边（spec R2，design D2 v3）：查询面仅取索引锁、SHALL NOT 取目标锁——
 *    仅预置目标 .lock 新鲜残留（索引锁空闲）→ memory_index 照常返回正常条目且
 *    重建正常执行（无披露行、索引文件生成）。若查询面错误地取了目标锁，会忙等
 *    ~1s 后超时跳过重建并披露，本用例即失败（速度面：正常路径毫秒级返回）。
 * ② 超时跳过披露（spec R3，design D4 v3）：仅索引锁被占（目标锁不预置）→
 *    memory_index 查询照常返回（条目来自 scanMemoryDir，不依赖重建）、动态输出
 *    末尾含「L2 索引重建已跳过」披露行（含原因）、不整体报错；重建被跳过的
 *    盘面证据 = 索引文件未被创建。
 * ③ 工具描述载明披露信号（spec R3 Scenario S7 的 AND 子句）。
 *
 * 隔离：execute 传 scope: "L2" + cwd = tmpRoot（L1 分支整体跳过、L2 全走
 * tmpdir 桩），不触真实 L1（~/.pi/agent）与真实索引 MEMORY.md。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { setupTmpMemoryDir, type TmpMemoryDir } from "./helpers/tmp-memory-dir";
import { lockDirOf, plantFreshLock } from "./helpers/write-lock-fixtures";

let env: TmpMemoryDir;

beforeEach(() => {
	env = setupTmpMemoryDir("pi-memory-wl-qf-");
});

afterEach(() => {
	env.cleanup();
});

/** fake pi 捕获注册的 memory_index execute（模块级单例，只加载一次） */
async function captureMemoryIndexExecute(): Promise<{
	execute: (...args: unknown[]) => Promise<{ content: { text: string }[]; details: object }>;
	description: string[] | string;
}> {
	const registerTool = vi.fn();
	const mod = await import("../index");
	mod.default({ registerTool, on: vi.fn(), registerCommand: vi.fn() } as any);
	const registered = registerTool.mock.calls.find(
		(c: any[]) => c[0].name === "memory_index",
	)![0];
	return {
		execute: registered.execute.bind(registered),
		description: registered.description,
	};
}

describe("查询面无反向边（任务 3.7 场景 A，spec R2）", () => {
	it("仅目标锁被占 → memory_index 照常返回条目，重建正常执行（查询面不取目标锁）", async () => {
		env.createFile("alpha--tech-a.md", "# Alpha 主题\n内容正文。\n");
		const targetLock = lockDirOf(path.join(env.memoryDir, "alpha--tech-a.md"));
		plantFreshLock(targetLock);

		const { execute } = await captureMemoryIndexExecute();
		const result = await execute("id", { scope: "L2" }, undefined, undefined, {
			cwd: env.tmpRoot,
		});
		const text = result.content[0].text;

		// 查询结果照常（条目来自 scanMemoryDir，不经过目标锁）
		expect(text).toContain("| alpha | tech-a | ");
		// 无反向边：查询面未取目标锁——若错误地取了，将忙等 ~1s 超时并披露「索引重建已跳过」
		expect(text).not.toContain("索引重建已跳过");
		// 索引锁空闲 → 重建正常执行（盘面证据：索引文件生成）
		expect(
			fs.existsSync(path.join(env.memoryDir, "MEMORY.md")),
		).toBe(true);
		// 新鲜目标锁无人清理（查询面未触碰）：残留存留
		expect(fs.existsSync(targetLock)).toBe(true);
	});
});

describe("重建超时跳过并披露（任务 3.7 场景 B，spec R3）", () => {
	it("仅索引锁被占 → 查询照常、末尾披露「L2 索引重建已跳过」、不整体报错", async () => {
		env.createFile("alpha--tech-a.md", "# Alpha 主题\n内容正文。\n");
		const idxPath = path.join(env.memoryDir, "MEMORY.md");
		plantFreshLock(lockDirOf(idxPath));

		const { execute } = await captureMemoryIndexExecute();
		const result = await execute("id", { scope: "L2" }, undefined, undefined, {
			cwd: env.tmpRoot,
		});
		const text = result.content[0].text;

		// 查询结果照常（不依赖重建）
		expect(text).toContain("| alpha | tech-a | ");
		// 不整体报错：正常返回形态（content + details，无 isError 标记）
		expect(result.details).toEqual({});
		expect((result as { isError?: boolean }).isError).toBeUndefined();
		// 披露行含层级与原因
		expect(text).toContain("L2 索引重建已跳过");
		expect(text).toContain("无法获取文件锁");
		// 披露在动态输出末尾（条目在前、披露在后）
		expect(text.indexOf("| alpha | tech-a | ")).toBeLessThan(
			text.indexOf("索引重建已跳过"),
		);
		// 重建被跳过的盘面证据：索引文件未被创建
		expect(fs.existsSync(idxPath)).toBe(false);
	});

	it("memory_index 工具描述载明「索引重建已跳过」披露信号（S7 的 AND 子句）", async () => {
		const { description } = await captureMemoryIndexExecute();
		const desc = Array.isArray(description) ? description.join("\n") : description;
		expect(desc).toContain("索引重建已跳过");
	});
});
