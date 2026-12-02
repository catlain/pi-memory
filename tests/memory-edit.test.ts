/**
 * memory_edit 单元测试 — 正例 + 各拒绝形态 + 冲突报告非阻断断言
 *
 * 基线对齐 index-memory-update.test.ts：真实 tmpdir 桩（L2 = {cwd}/.pi/memory），
 * 不 mock fs、不触真实全局记忆目录。
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { executeMemoryEdit } from "../lib/memory-edit";
import { setupTmpMemoryDir, type TmpMemoryDir } from "./helpers/tmp-memory-dir";

let env: TmpMemoryDir;

beforeEach(() => {
	env = setupTmpMemoryDir("pi-memory-edit-");
});

afterEach(() => {
	env.cleanup();
});

describe("executeMemoryEdit", () => {
	it("正例：oldText 唯一命中替换成功，返回摘要含文件名与替换计数", async () => {
		env.createFile(
			"alpha--tech-a,domain-b.md",
			"# alpha 主题\n\n第一行结论。\nold line 待替换。\n",
		);
		const result = await executeMemoryEdit(
			{
				fileName: "alpha--tech-a,domain-b.md",
				oldText: "old line 待替换。",
				newText: "new line 已替换。",
			},
			env.tmpRoot,
		);
		const text = result.content[0].text;
		expect(text).toContain("✅ 已编辑记忆: alpha--tech-a,domain-b.md");
		expect(text).toContain("替换 1 处");
		expect(env.readFile("alpha--tech-a,domain-b.md")).toContain("new line 已替换。");
		expect(env.readFile("alpha--tech-a,domain-b.md")).not.toContain("old line 待替换。");
	});

	it("冲突检测调用断言：目标与其他文件同 topic → 编辑成功且返回文本含冲突报告（非阻断）", async () => {
		env.createFile("alpha--tech-a,domain-b.md", "# alpha\n\n结论 A。\n可编辑段。\n");
		env.createFile(
			"alpha--tech-c,domain-d.md",
			"# alpha\n\n结论 C（同 topic 既有文件）。\n",
		);
		const result = await executeMemoryEdit(
			{
				fileName: "alpha--tech-a,domain-b.md",
				oldText: "可编辑段。",
				newText: "已编辑段。",
			},
			env.tmpRoot,
		);
		const text = result.content[0].text;
		// 编辑成功（非阻断）
		expect(text).toContain("✅ 已编辑记忆");
		// 冲突报告段出现且含冲突对象
		expect(text).toContain("语义冲突候选");
		expect(text).toContain("alpha--tech-c,domain-d.md");
		// 文件确实已替换（非阻断实证）
		expect(env.readFile("alpha--tech-a,domain-b.md")).toContain("已编辑段。");
	});

	it("无冲突时返回文本不含冲突报告段", async () => {
		env.createFile("alpha--tech-a.md", "# alpha\n\n结论。\n可编辑段。\n");
		const result = await executeMemoryEdit(
			{
				fileName: "alpha--tech-a.md",
				oldText: "可编辑段。",
				newText: "已编辑段。",
			},
			env.tmpRoot,
		);
		expect(result.content[0].text).not.toContain("语义冲突候选");
	});

	it("目标不存在 → 拒绝并提示 memory_update", async () => {
		const result = await executeMemoryEdit(
			{ fileName: "ghost--tech-a.md", oldText: "x", newText: "y" },
			env.tmpRoot,
		);
		const text = result.content[0].text;
		expect(text).toContain("❌ 目标不存在");
		expect(text).toContain("memory_update");
	});

	it("oldText 缺失 → 拒绝且文件内容不变", async () => {
		const original = "# alpha\n\n结论。\n";
		env.createFile("alpha--tech-a.md", original);
		const result = await executeMemoryEdit(
			{
				fileName: "alpha--tech-a.md",
				oldText: "文件里没有这句话",
				newText: "y",
			},
			env.tmpRoot,
		);
		expect(result.content[0].text).toContain("oldText");
		expect(result.content[0].text).toContain("未找到");
		expect(env.readFile("alpha--tech-a.md")).toBe(original);
	});

	it("oldText 非唯一 → 拒绝且文件内容不变", async () => {
		const original = "# alpha\n\n重复句。\n中间行。\n重复句。\n";
		env.createFile("alpha--tech-a.md", original);
		const result = await executeMemoryEdit(
			{ fileName: "alpha--tech-a.md", oldText: "重复句。", newText: "y" },
			env.tmpRoot,
		);
		expect(result.content[0].text).toContain("oldText 非唯一");
		expect(env.readFile("alpha--tech-a.md")).toBe(original);
	});

	it("oldText 为空 → 拒绝", async () => {
		const result = await executeMemoryEdit(
			{ fileName: "alpha--tech-a.md", oldText: "", newText: "y" },
			env.tmpRoot,
		);
		expect(result.content[0].text).toContain("oldText 不能为空");
	});

	it("路径穿越（../../）→ 拒绝且文件系统无变更", async () => {
		const result = await executeMemoryEdit(
			{ fileName: "../../evil.md", oldText: "x", newText: "y" },
			env.tmpRoot,
		);
		expect(result.content[0].text).toContain("记忆目录内的 .md 文件");
		// 目录外无文件被创建
		expect(fs.existsSync(path.join(env.tmpRoot, "evil.md"))).toBe(false);
		expect(fs.existsSync(path.join(env.tmpRoot, ".pi", "evil.md"))).toBe(false);
	});

	it("显式 .. 文件名 → 拒绝", async () => {
		const result = await executeMemoryEdit(
			{ fileName: "foo..md", oldText: "x", newText: "y" },
			env.tmpRoot,
		);
		expect(result.content[0].text).toContain('拒绝路径分隔符与 ".."');
	});

	it("绝对路径 → 拒绝", async () => {
		const result = await executeMemoryEdit(
			{ fileName: path.join(os.tmpdir(), "evil.md"), oldText: "x", newText: "y" },
			env.tmpRoot,
		);
		expect(result.content[0].text).toContain("记忆目录内的 .md 文件");
	});

	it("MEMORY.md → 拒绝（索引文件非记忆文件）", async () => {
		const result = await executeMemoryEdit(
			{ fileName: "MEMORY.md", oldText: "x", newText: "y" },
			env.tmpRoot,
		);
		expect(result.content[0].text).toContain(
			"索引文件 MEMORY.md 不可作为记忆文件操作",
		);
	});
});
