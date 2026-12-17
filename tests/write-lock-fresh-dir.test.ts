/**
 * 首次写入尚不存在的记忆目录（memory-write-file-lock 任务 2.2 遗留验证条款，
 * spec R1 Scenario「首次写入尚不存在的记忆目录」；不新增任务号，批报告单列）
 *
 * 验证点：父目录创建（递归 mkdir）发生在取锁之前——file-lock 的锁载体创建
 * （非递归 mkdir）要求父目录存在；干净 tmpRoot（无 .pi/memory）下首写正常成功。
 *
 * 隔离：手工 mkdtemp 干净 tmpRoot，不触真实 L1 与真实索引。
 */

import { afterEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { executeMemoryUpdate } from "../lib/memory-update";

const tmpRoots: string[] = [];

afterEach(() => {
	for (const root of tmpRoots.splice(0)) {
		fs.rmSync(root, { recursive: true, force: true });
	}
});

describe("首次写入尚不存在的 L2 记忆目录（2.2 遗留验证）", () => {
	it("memory_update 首写：父目录在取锁前创建成功，写入与取锁正常完成", () => {
		const cleanRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pi-memory-wl-fresh-"));
		tmpRoots.push(cleanRoot);
		// 前置：.pi/memory 尚不存在
		expect(fs.existsSync(path.join(cleanRoot, ".pi", "memory"))).toBe(false);

		const result = executeMemoryUpdate(
			{ fileName: "gamma--tech-c.md", content: "首次写入内容。\n" },
			cleanRoot,
		);

		expect(result.content[0].text).not.toContain("❌");
		expect(
			fs.readFileSync(
				path.join(cleanRoot, ".pi", "memory", "gamma--tech-c.md"),
				"utf-8",
			),
		).toContain("首次写入内容。");
		// 索引文件同面生成（rebuildIndex 正常执行）
		expect(
			fs.existsSync(path.join(cleanRoot, ".pi", "memory", "MEMORY.md")),
		).toBe(true);
	});
});
