/**
 * memory_rename 单元测试 — 正例（含索引同步断言）+ 各拒绝形态 + 同层判定
 *
 * 基线对齐 index-memory-update.test.ts：真实 tmpdir 桩（L2 = {cwd}/.pi/memory），
 * 不 mock fs、不触真实全局记忆目录。跨层用例走参数形态（同层判定先于文件 IO）。
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { executeMemoryRename, isSameDir } from "../lib/memory-rename";
import { rebuildIndex } from "../lib/writer";
import { setupTmpMemoryDir, type TmpMemoryDir } from "./helpers/tmp-memory-dir";

let env: TmpMemoryDir;

beforeEach(() => {
	env = setupTmpMemoryDir("pi-memory-rename-");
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
	const content = fs.readFileSync(indexPath(), "utf-8");
	return (content.match(/^\| \d+ \|/gm) ?? []).length;
}

describe("isSameDir（同层判定）", () => {
	it("大小写无关：仅大小写不同的目录判为同层（Windows 语义）", () => {
		expect(isSameDir("C:\\data\\Memory", "C:\\data\\memory")).toBe(true);
		expect(isSameDir("C:\\Data\\memory", "C:\\data\\Memory")).toBe(true);
	});

	it("同一目录（path.relative === ''）判为同层；不同目录判为异层", () => {
		expect(isSameDir("/a/b", "/a/b")).toBe(true);
		expect(isSameDir("/a/b", "/a/c")).toBe(false);
	});
});

describe("executeMemoryRename", () => {
	it("正例：改名成功 + MEMORY.md 索引同步（条目数不变、旧名消失、新名出现）", async () => {
		env.createFile("alpha--tech-a.md", "# alpha\n\n结论 A。\n");
		env.createFile("beta--tech-b.md", "# beta\n\n结论 B。\n");
		seedIndex();
		expect(indexEntryCount()).toBe(2);

		const result = await executeMemoryRename(
			{ from: "alpha--tech-a.md", to: "alpha--tech-a2.md" },
			env.tmpRoot,
		);
		const text = result.content[0].text;
		expect(text).toContain("✅ 已重命名: alpha--tech-a.md → alpha--tech-a2.md");
		expect(text).toContain("MEMORY.md 索引已同步");

		expect(fs.existsSync(path.join(env.memoryDir, "alpha--tech-a.md"))).toBe(false);
		expect(fs.existsSync(path.join(env.memoryDir, "alpha--tech-a2.md"))).toBe(true);
		expect(indexEntryCount()).toBe(2);
		const indexContent = fs.readFileSync(indexPath(), "utf-8");
		expect(indexContent).not.toContain("alpha--tech-a.md");
		expect(indexContent).toContain("alpha--tech-a2.md");
	});

	it("from 豁免：同 topic 只改 kw 段的改名放行（to 取代 from，不构成双文件）", async () => {
		env.createFile("gamma--tech-a.md", "# gamma\n\n结论。\n");
		const result = await executeMemoryRename(
			{ from: "gamma--tech-a.md", to: "gamma--tech-b,domain-x.md" },
			env.tmpRoot,
		);
		expect(result.content[0].text).toContain("✅ 已重命名");
		expect(fs.existsSync(path.join(env.memoryDir, "gamma--tech-b,domain-x.md"))).toBe(true);
	});

	it("from 不存在 → 拒绝", async () => {
		const result = await executeMemoryRename(
			{ from: "ghost--tech-a.md", to: "new--tech-a.md" },
			env.tmpRoot,
		);
		expect(result.content[0].text).toContain("❌ 源文件不存在");
	});

	it("to 已存在 → 拒绝且原文件不变（不覆盖）", async () => {
		env.createFile("gamma--tech-a.md", "# gamma\n\n旧内容。\n");
		env.createFile("gamma--tech-b.md", "# gamma B\n\n不可覆盖。\n");
		const result = await executeMemoryRename(
			{ from: "gamma--tech-a.md", to: "gamma--tech-b.md" },
			env.tmpRoot,
		);
		expect(result.content[0].text).toContain("❌ 目标文件已存在");
		// 原文件不变
		expect(fs.existsSync(path.join(env.memoryDir, "gamma--tech-a.md"))).toBe(true);
		expect(env.readFile("gamma--tech-b.md")).toContain("不可覆盖");
	});

	it("to 非法 facet（foo:bar）→ 拒绝并返回校验错误", async () => {
		env.createFile("gamma--tech-a.md", "# gamma\n\n结论。\n");
		const result = await executeMemoryRename(
			{ from: "gamma--tech-a.md", to: "gamma--foo:bar.md" },
			env.tmpRoot,
		);
		expect(result.content[0].text).toContain("不在受控五类");
		expect(fs.existsSync(path.join(env.memoryDir, "gamma--tech-a.md"))).toBe(true);
	});

	it("to 与其他既有文件同 topic（detectConflicts 命中）→ 拒绝并提示合并或 delete", async () => {
		env.createFile("alpha--tech-a.md", "# alpha\n\n既有。\n");
		env.createFile("beta--tech-b.md", "# beta\n\n源。\n");
		const result = await executeMemoryRename(
			{ from: "beta--tech-b.md", to: "alpha--tech-c.md" },
			env.tmpRoot,
		);
		const text = result.content[0].text;
		expect(text).toContain("❌ 改名被拒绝");
		expect(text).toContain("alpha--tech-a.md");
		expect(text).toContain("memory_delete");
		// 原文件不变
		expect(fs.existsSync(path.join(env.memoryDir, "beta--tech-b.md"))).toBe(true);
		expect(fs.existsSync(path.join(env.memoryDir, "alpha--tech-c.md"))).toBe(false);
	});

	it("跨层（L1 → L2）→ 拒绝并提示 delete + update 重组", async () => {
		const result = await executeMemoryRename(
			{ from: "alpha--tech-a.md", to: "alpha--tech-a.md", scope: "L1", toScope: "L2" },
			env.tmpRoot,
		);
		const text = result.content[0].text;
		expect(text).toContain("❌ 不支持跨层移动");
		expect(text).toContain("memory_delete + memory_update");
	});

	it("to 路径穿越（../../）→ 拒绝且文件系统无变更", async () => {
		env.createFile("gamma--tech-a.md", "# gamma\n\n结论。\n");
		const result = await executeMemoryRename(
			{ from: "gamma--tech-a.md", to: "../../evil.md" },
			env.tmpRoot,
		);
		expect(result.content[0].text).toContain("记忆目录内的 .md 文件");
		expect(fs.existsSync(path.join(env.memoryDir, "gamma--tech-a.md"))).toBe(true);
		expect(fs.existsSync(path.join(env.tmpRoot, "evil.md"))).toBe(false);
	});

	it("from / to 为 MEMORY.md → 均拒绝（索引文件非记忆文件）", async () => {
		const toMemory = await executeMemoryRename(
			{ from: "gamma--tech-a.md", to: "MEMORY.md" },
			env.tmpRoot,
		);
		expect(toMemory.content[0].text).toContain(
			"索引文件 MEMORY.md 不可作为记忆文件操作",
		);
		const fromMemory = await executeMemoryRename(
			{ from: "MEMORY.md", to: "gamma--tech-a.md" },
			env.tmpRoot,
		);
		expect(fromMemory.content[0].text).toContain(
			"索引文件 MEMORY.md 不可作为记忆文件操作",
		);
	});
});
