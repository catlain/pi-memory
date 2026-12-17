/**
 * 索引锁覆盖写工具落盘全程（memory-write-file-lock 任务 3.6，spec R2）
 *
 * 验证点（design D2 v3）：四个写工具在临界区入口一次取齐目标锁与该层索引锁、
 * 持有至临界区结束——memory_edit 不触发 rebuildIndex（文件名未变）也 SHALL 同样
 * 持索引锁（阻止查询面在其落盘期间重建读到截断态）。构造：仅预置该层
 * MEMORY.md.lock 新鲜残留锁（模拟另一会话持索引锁）→ 四工具均应卡在索引锁、
 * 按 fail-closed 超时报错，且目标文件内容、.md 目录成员、索引文件三面零改动
 * ——索引文件未被创建（existsSync === false）是「重建从未执行」的盘面证据，
 * 即索引锁覆盖了工具落盘全程（含无重建调用的 edit）。
 *
 * 与任务 3.2 用例（write-lock-timeout.test.ts「update：索引锁被占」）的断言面
 * 差异：3.2 只断言超时回执 + 内容不变（单工具单点）；本文件 it.each 四工具同构，
 * 增量断言 = .md 目录成员不变 + 索引文件零触碰 + 索引锁目录存留（失败路径
 * 无降级直写的锁面证据）。
 *
 * 隔离：全部用例走 L2 = {tmpRoot}/.pi/memory（真实 tmpdir 桩），不 mock fs、
 * 不触真实 L1（~/.pi/agent）与真实索引 MEMORY.md。
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { executeMemoryUpdate } from "../lib/memory-update";
import { executeMemoryEdit } from "../lib/memory-edit";
import { executeMemoryDelete } from "../lib/memory-delete";
import { executeMemoryRename } from "../lib/memory-rename";
import { setupTmpMemoryDir, type TmpMemoryDir } from "./helpers/tmp-memory-dir";
import { lockDirOf, plantFreshLock } from "./helpers/write-lock-fixtures";

const ORIGINAL = "# alpha 记忆\n\n原始正文。\n";
const TARGET = "alpha--tech-a.md";

type CoverageCase = {
	name: string;
	run: (env: TmpMemoryDir) =>
		| { content: { text: string }[]; isError?: boolean }
		| Promise<{ content: { text: string }[]; isError?: boolean }>;
};

const cases: CoverageCase[] = [
	{
		name: "memory_update（整文件覆写）",
		run: (env) =>
			executeMemoryUpdate(
				{ fileName: TARGET, content: "竞态覆写不应落盘。\n" },
				env.tmpRoot,
			),
	},
	{
		name: "memory_edit（不触发 rebuildIndex 也持索引锁）",
		run: (env) =>
			executeMemoryEdit(
				{ fileName: TARGET, oldText: "原始正文。", newText: "竞态替换不应落盘。" },
				env.tmpRoot,
			),
	},
	{
		name: "memory_delete（目录成员写）",
		run: (env) => executeMemoryDelete({ fileName: TARGET }, env.tmpRoot),
	},
	{
		name: "memory_rename（from/to 双锁 + 索引锁）",
		run: (env) =>
			executeMemoryRename(
				{ from: TARGET, to: "beta--tech-b.md" },
				env.tmpRoot,
			),
	},
];

let env: TmpMemoryDir;

beforeEach(() => {
	env = setupTmpMemoryDir("pi-memory-wl-idx-");
});

afterEach(() => {
	env.cleanup();
});

describe("索引锁覆盖写工具落盘全程（任务 3.6，spec R2）", () => {
	it.each(cases)("$name：索引锁被占 → 超时回执，目标文件/目录成员/索引文件零改动", async (c) => {
		env.createFile(TARGET, ORIGINAL);
		const targetPath = path.join(env.memoryDir, TARGET);
		const idxPath = path.join(env.memoryDir, "MEMORY.md");
		const idxLock = lockDirOf(idxPath);
		plantFreshLock(idxLock);
		// 前置：索引文件尚不存在（后续 existsSync === false 才是「重建从未执行」）
		expect(fs.existsSync(idxPath)).toBe(false);

		const result = await c.run(env);

		// fail-closed 超时回执（lockTimeoutResult 单源文案）
		expect(result.isError).toBe(true);
		expect(result.content[0].text).toContain(`写入失败: ${TARGET}`);
		expect(result.content[0].text).toContain("其他会话正在写入");
		expect(result.content[0].text).toContain("稍后重试");

		// 目标文件内容不变（无降级直写）
		expect(fs.readFileSync(targetPath, "utf-8")).toBe(ORIGINAL);
		// .md 目录成员不变（delete/rename 的目录成员写未发生）
		const mdMembers = fs
			.readdirSync(env.memoryDir)
			.filter((f) => f.endsWith(".md"))
			.sort();
		expect(mdMembers).toEqual([TARGET]);
		// 索引文件零触碰：重建从未执行（索引锁覆盖了落盘全程的证据）
		expect(fs.existsSync(idxPath)).toBe(false);
		// 新鲜索引锁存留：无人取得该锁、无降级直写路径
		expect(fs.existsSync(idxLock)).toBe(true);
	});
});
