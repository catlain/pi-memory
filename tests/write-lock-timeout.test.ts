/**
 * 写路径互斥 — 拿锁超时错误回执（memory-write-file-lock 任务 3.2，spec R3）
 * 与残留锁自愈（任务 3.3，spec R4）
 *
 * 隔离：全部用例走 L2 = {tmpRoot}/.pi/memory（真实 tmpdir 桩），
 * 不 mock fs、不触真实 L1（~/.pi/agent）与真实索引 MEMORY.md。
 *
 * 构造方式：withFileLock 同步忙等，无法在单进程事件循环内并行持有锁——
 * 「他人持锁中」以预置新鲜残留锁目录（mtime = now）模拟另一会话持锁；
 * 取锁方将忙等重试约 1s（50 × 20ms）后按 fail-closed 报错。
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { executeMemoryUpdate } from "../lib/memory-update";
import { executeMemoryEdit } from "../lib/memory-edit";
import { executeMemoryRename } from "../lib/memory-rename";
import { setupTmpMemoryDir, type TmpMemoryDir } from "./helpers/tmp-memory-dir";
import { lockDirOf, plantFreshLock, plantStaleLock } from "./helpers/write-lock-fixtures";

let env: TmpMemoryDir;

beforeEach(() => {
	env = setupTmpMemoryDir("pi-memory-wl-tmo-");
});

afterEach(() => {
	env.cleanup();
});

/** 断言超时回执的三要素文案 + isError 标记（lockTimeoutResult 单源） */
function expectTimeoutReceipt(text: string, fileName: string): void {
	expect(text).toContain(`写入失败: ${fileName}`);
	expect(text).toContain("其他会话正在写入");
	expect(text).toContain("稍后重试");
}

describe("拿锁超时错误回执（任务 3.2，spec R3）", () => {
	it("update：目标锁被占 → fail-closed 回执，无降级直写（内容不变）", async () => {
		env.createFile("alpha--tech-a.md", "既有内容（未被覆写）。\n");
		const target = path.join(env.memoryDir, "alpha--tech-a.md");
		plantFreshLock(lockDirOf(target));

		const result = executeMemoryUpdate(
			{ fileName: "alpha--tech-a.md", content: "竞态写入不应落盘。\n" },
			env.tmpRoot,
		);
		expect(result.isError).toBe(true);
		expectTimeoutReceipt(result.content[0].text, "alpha--tech-a.md");
		// 无降级直写、无静默成功
		expect(fs.readFileSync(target, "utf-8")).not.toContain("竞态写入");
	});

	it("update：索引锁被占 → 索引锁路径同样 fail-closed，文件不变", async () => {
		env.createFile("alpha--tech-a.md", "既有内容。\n");
		plantFreshLock(lockDirOf(path.join(env.memoryDir, "MEMORY.md")));

		const result = executeMemoryUpdate(
			{ fileName: "alpha--tech-a.md", content: "竞态写入不应落盘。\n" },
			env.tmpRoot,
		);
		expect(result.isError).toBe(true);
		expectTimeoutReceipt(result.content[0].text, "alpha--tech-a.md");
		expect(fs.readFileSync(path.join(env.memoryDir, "alpha--tech-a.md"), "utf-8")).not.toContain(
			"竞态写入",
		);
	});

	it("rename：from 锁被占 → fail-closed 回执，文件未被改名", async () => {
		env.createFile("alpha--tech-a.md", "待迁移内容。\n");
		plantFreshLock(lockDirOf(path.join(env.memoryDir, "alpha--tech-a.md")));

		const result = await executeMemoryRename(
			{ from: "alpha--tech-a.md", to: "beta--tech-b.md" },
			env.tmpRoot,
		);
		expect(result.isError).toBe(true);
		expectTimeoutReceipt(result.content[0].text, "alpha--tech-a.md");
		// 无改名发生
		expect(fs.existsSync(path.join(env.memoryDir, "alpha--tech-a.md"))).toBe(true);
		expect(fs.existsSync(path.join(env.memoryDir, "beta--tech-b.md"))).toBe(false);
	});
});

describe("残留锁自愈（任务 3.3，spec R4）", () => {
	it("过时目标锁（mtime 超 10s）→ edit 写入成功且残留锁被清理", async () => {
		env.createFile("alpha--tech-a.md", "旧句子待替换。\n");
		const target = path.join(env.memoryDir, "alpha--tech-a.md");
		plantStaleLock(lockDirOf(target));

		const result = await executeMemoryEdit(
			{ fileName: "alpha--tech-a.md", oldText: "旧句子待替换。", newText: "新句子已替换。" },
			env.tmpRoot,
		);
		expect(result.content[0].text).not.toContain("❌");
		expect(fs.readFileSync(target, "utf-8")).toContain("新句子已替换");
		expect(fs.existsSync(lockDirOf(target))).toBe(false);
	});

	it("过时索引锁（目标锁不预置）→ edit 写入成功且索引锁目录被清理", async () => {
		env.createFile("alpha--tech-a.md", "旧句子待替换。\n");
		const idx = path.join(env.memoryDir, "MEMORY.md");
		plantStaleLock(lockDirOf(idx));

		const result = await executeMemoryEdit(
			{ fileName: "alpha--tech-a.md", oldText: "旧句子待替换。", newText: "新句子已替换。" },
			env.tmpRoot,
		);
		expect(result.content[0].text).not.toContain("❌");
		expect(env.readFile("alpha--tech-a.md")).toContain("新句子已替换");
		expect(fs.existsSync(lockDirOf(idx))).toBe(false);
	});

	it("新鲜残留锁 → 按拿锁失败报错，锁目录存留（无后台清理）、文件未被修改", async () => {
		env.createFile("alpha--tech-a.md", "既有内容（保持不变）。\n");
		const target = path.join(env.memoryDir, "alpha--tech-a.md");
		plantFreshLock(lockDirOf(target));

		const result = await executeMemoryEdit(
			{ fileName: "alpha--tech-a.md", oldText: "既有内容（保持不变）。", newText: "x" },
			env.tmpRoot,
		);
		expect(result.isError).toBe(true);
		// 锁目录存留：无后台清理，该目标此后不再被写时残留目录保持原样
		expect(fs.existsSync(lockDirOf(target))).toBe(true);
		// 文件未被修改
		expect(fs.readFileSync(target, "utf-8")).toBe("既有内容（保持不变）。\n");
	});

	// ↓↓↓ 归档期返工 N1：Windows 上 rmSync 对叶名含非 ASCII 的直接路径不可靠（探针
	// .pi/tmp/mwfl-probe/rm-sync-nonascii-v4.log / -v5.log），生产形态记忆文件名 kw 段必含
	// 中文——以下三个用例锁定含非 ASCII 路径形态的残留锁自愈与正常释放（spec「残留锁自愈
	// 与索引零污染」Scenario「含非 ASCII 路径的残留锁自愈」）。

	it("非 ASCII 形态 (a)：目标锁目录名含中文（记忆文件名 kw 段中文）→ 残留锁自愈写入成功", async () => {
		env.createFile("alpha--domain-残留锁.md", "旧句子待替换。\n");
		const target = path.join(env.memoryDir, "alpha--domain-残留锁.md");
		plantStaleLock(lockDirOf(target));

		const result = await executeMemoryEdit(
			{ fileName: "alpha--domain-残留锁.md", oldText: "旧句子待替换。", newText: "新句子已替换。" },
			env.tmpRoot,
		);
		expect(result.content[0].text).not.toContain("❌");
		expect(fs.readFileSync(target, "utf-8")).toContain("新句子已替换");
		expect(fs.existsSync(lockDirOf(target))).toBe(false);
		expect(fs.existsSync(lockDirOf(path.join(env.memoryDir, "MEMORY.md")))).toBe(false);
	});

	it("非 ASCII 形态 (b)：父路径含中文而锁目录名 ASCII → 残留索引锁自愈写入成功", async () => {
		// tmpRoot 叶名含中文（setupTmpMemoryDir 的 mkdtemp prefix 带中文段）；
		// 本用例 cleanup 依赖 helper 的安全逐层删除（removeTreeSafe）
		const cnEnv = setupTmpMemoryDir("pi-memory-wl-tmo-记忆库-");
		try {
			cnEnv.createFile("alpha--tech-a.md", "旧句子待替换。\n");
			const idx = path.join(cnEnv.memoryDir, "MEMORY.md");
			plantStaleLock(lockDirOf(idx));

			const result = await executeMemoryEdit(
				{ fileName: "alpha--tech-a.md", oldText: "旧句子待替换。", newText: "新句子已替换。" },
				cnEnv.tmpRoot,
			);
			expect(result.content[0].text).not.toContain("❌");
			expect(cnEnv.readFile("alpha--tech-a.md")).toContain("新句子已替换");
			expect(fs.existsSync(lockDirOf(idx))).toBe(false);
			expect(fs.existsSync(lockDirOf(path.join(cnEnv.memoryDir, "alpha--tech-a.md")))).toBe(false);
		} finally {
			cnEnv.cleanup();
		}
	});

	it("非 ASCII 形态 (c)：正常释放——含中文文件名新建写入后目标锁与索引锁目录均不存在", () => {
		const fileName = "alpha--domain-残留锁.md";
		const target = path.join(env.memoryDir, fileName);

		const result = executeMemoryUpdate({ fileName, content: "中文文件名直写内容。\n" }, env.tmpRoot);
		expect(result.isError).toBeFalsy(); // 成功形态：isError 不设置（可选字段）
		expect(fs.readFileSync(target, "utf-8")).toContain("中文文件名直写内容");
		expect(fs.existsSync(lockDirOf(target))).toBe(false);
		expect(fs.existsSync(lockDirOf(path.join(env.memoryDir, "MEMORY.md")))).toBe(false);
	});
});
