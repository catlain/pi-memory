/**
 * memory_edit 回归 — newText 含替换记号时逐字落盘
 *
 * 判例（2026-12-16）：newText 含 5 处 `$'\r'`（bash 检测回车符的惯用写法）时，
 * 文件尾部内容被注入 5 次（93 行 → 179 行），工具仍报成功。
 * 机理：字符串模式的 replace 会把替换串里的记号当特殊含义解释（不是字面量）——
 * $$ → 单个 $；$& → 匹配到的 oldText；$` → 匹配位置之前的全部文本；$' → 匹配位置之后的全部文本。
 * 修复：函数式替换 content.replace(oldText, () => newText)，函数返回值不做记号解释。
 *
 * 基线对齐 memory-edit.test.ts：真实 tmpdir 桩（L2 = {cwd}/.pi/memory），不 mock fs、
 * 不触真实全局记忆目录。
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { executeMemoryEdit } from "../lib/memory-edit";
import { setupTmpMemoryDir, type TmpMemoryDir } from "./helpers/tmp-memory-dir";

let env: TmpMemoryDir;

beforeEach(() => {
	env = setupTmpMemoryDir("pi-memory-edit-");
});

afterEach(() => {
	env.cleanup();
});

describe("executeMemoryEdit — newText 含替换记号时逐字落盘", () => {
	const tokens = [
		{ label: "$$（美元符转义）", token: "$$" },
		{ label: "$&（整段匹配）", token: "$&" },
		{ label: "$`（匹配位置之前的文本）", token: "$`" },
		{ label: "$'（匹配位置之后的文本）", token: "$'" },
	];

	for (const { label, token } of tokens) {
		it(`newText 含 ${label}：记号原样保留，文件其余部分不变，行数只增预期行数`, async () => {
			const head = "# alpha\n\n结论行。\n";
			const tail = "\n锚点之后第一行。\n锚点之后第二行。\n";
			const original = head + "锚点行。" + tail;
			env.createFile("alpha--tech-a.md", original);
			// newText 两行替换一行 → 行数只增 1
			const newText = "新行一，记号原样保留：" + token + "\n新行二。";

			const result = await executeMemoryEdit(
				{ fileName: "alpha--tech-a.md", oldText: "锚点行。", newText },
				env.tmpRoot,
			);

			expect(result.content[0].text).toContain("✅ 已编辑记忆");
			const actual = env.readFile("alpha--tech-a.md");
			// 期望值用字符串拼接构造，不依赖 replace 的替换记号语义
			expect(actual).toBe(head + newText + tail);
			expect(actual).toContain(newText);
			expect(actual.split("\n").length).toBe(original.split("\n").length + 1);
		});
	}
});
