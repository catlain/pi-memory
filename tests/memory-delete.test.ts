/**
 * memory_delete 单元测试 — 正例（含索引条目数断言）+ 各拒绝形态
 *
 * 基线对齐 index-memory-update.test.ts：真实 tmpdir 桩（L2 = {cwd}/.pi/memory），
 * 不 mock fs、不触真实全局记忆目录。
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { executeMemoryDelete } from "../lib/memory-delete";
import { rebuildIndex } from "../lib/writer";
import { setupTmpMemoryDir, type TmpMemoryDir } from "./helpers/tmp-memory-dir";

let env: TmpMemoryDir;

beforeEach(() => {
	env = setupTmpMemoryDir("pi-memory-delete-");
});

afterEach(() => {
	env.cleanup();
});

function indexPath(): string {
	return path.join(env.memoryDir, "MEMORY.md");
}

function seedIndex(): void {
	rebuildIndex(env.memoryDir, indexPath(), "L2");
}

function indexEntryCount(): number {
	// rebuildIndex 条目为表格行形态：`| 1 | 文件名 | kws |`（writer.ts 文件清单区）
	const content = fs.readFileSync(indexPath(), "utf-8");
	return (content.match(/^\| \d+ \|/gm) ?? []).length;
}

describe("executeMemoryDelete", () => {
	it("正例：删除成功 + MEMORY.md 索引同步（旧条目消失、剩余条目保留、条目数正确）", async () => {
		env.createFile("alpha--tech-a.md", "# alpha\n\n结论 A。\n");
		env.createFile("beta--tech-b.md", "# beta\n\n结论 B。\n");
		seedIndex();
		expect(indexEntryCount()).toBe(2);

		const result = await executeMemoryDelete(
			{ fileName: "alpha--tech-a.md" },
			env.tmpRoot,
		);
		const text = result.content[0].text;
		expect(text).toContain("✅ 已删除记忆: alpha--tech-a.md");
		expect(text).toContain("MEMORY.md 索引已同步");
		expect(text).toContain("剩余 1 个记忆文件");

		// 文件确实删除
		expect(fs.existsSync(path.join(env.memoryDir, "alpha--tech-a.md"))).toBe(false);
		// 索引同步：被删条目消失、剩余条目保留、条目数 = 1
		expect(indexEntryCount()).toBe(1);
		const indexContent = fs.readFileSync(indexPath(), "utf-8");
		expect(indexContent).not.toContain("alpha--tech-a.md");
		expect(indexContent).toContain("beta--tech-b.md");
	});

	it("目标不存在 → 拒绝", async () => {
		const result = await executeMemoryDelete(
			{ fileName: "ghost--tech-a.md" },
			env.tmpRoot,
		);
		expect(result.content[0].text).toContain("❌ 目标不存在");
	});

	it("路径穿越（../../）→ 拒绝且文件系统无变更", async () => {
		const result = await executeMemoryDelete(
			{ fileName: "../../evil.md" },
			env.tmpRoot,
		);
		expect(result.content[0].text).toContain("记忆目录内的 .md 文件");
		expect(fs.existsSync(path.join(env.tmpRoot, "evil.md"))).toBe(false);
		expect(fs.existsSync(path.join(env.tmpRoot, ".pi", "evil.md"))).toBe(false);
	});

	it("MEMORY.md → 拒绝（索引文件非记忆文件）", async () => {
		const result = await executeMemoryDelete(
			{ fileName: "MEMORY.md" },
			env.tmpRoot,
		);
		expect(result.content[0].text).toContain(
			"索引文件 MEMORY.md 不可作为记忆文件操作",
		);
	});
});
