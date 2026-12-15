/**
 * overwrite-diff.ts 测试 — 行集合比对与覆写漂移摘要文案
 */

import { describe, expect, it } from "vitest";
import {
	buildOverwriteSummary,
	computeOverwriteDiff,
	OVERWRITE_HINT_MIN_LINES,
	OVERWRITE_HINT_RATIO,
} from "../lib/overwrite-diff";

const lines = (...ls: string[]) => `${ls.join("\n")}\n`;

describe("computeOverwriteDiff", () => {
	it.each([
		[
			"常规覆写 -7/+5（10 行原文，8 行新文含 3 行原文已有）",
			lines("l1", "l2", "l3", "l4", "l5", "l6", "l7", "l8", "l9", "l10"),
			lines("l1", "l2", "l3", "n1", "n2", "n3", "n4", "n5"),
			{ removedLines: 7, addedLines: 5 },
		],
		[
			"纯删除（新文为原文子集）",
			lines("a", "b", "c", "d", "e"),
			lines("a", "b"),
			{ removedLines: 3, addedLines: 0 },
		],
		[
			"纯新增（原文为新文子集）",
			lines("a", "b"),
			lines("a", "b", "c"),
			{ removedLines: 0, addedLines: 1 },
		],
		[
			"内容完全一致 0/0",
			lines("a", "b", "c"),
			lines("a", "b", "c"),
			{ removedLines: 0, addedLines: 0 },
		],
		[
			"空原文 → 全部计新增",
			"",
			lines("a", "b"),
			{ removedLines: 0, addedLines: 2 },
		],
		[
			"空新文 → 全部计删除",
			lines("a", "b"),
			"",
			{ removedLines: 2, addedLines: 0 },
		],
		[
			"重复行按单行计（集合语义）",
			lines("a", "a", "b"),
			lines("a", "b", "b", "c"),
			{ removedLines: 0, addedLines: 1 },
		],
		[
			"行 trim 后比对（空白差异不算漂移）",
			lines("a", "  b  ", "c"),
			lines("a", "b", "c", ""),
			{ removedLines: 0, addedLines: 0 },
		],
	])("%s", (_name, oldContent, newContent, expected) => {
		expect(computeOverwriteDiff(oldContent, newContent)).toEqual(expected);
	});
});

describe("buildOverwriteSummary", () => {
	it("摘要文案格式 -X 行 / +Y 行（7/10 本就触发指引，另断言触发形态）", () => {
		const summary = buildOverwriteSummary({ removedLines: 7, addedLines: 5 }, 10);
		expect(summary).toContain("本次覆写相对原文 -7 行 / +5 行");
		expect(summary).toContain("memory_edit");
	});

	it.each([
		["删除行数恰达下限且占比超阈值（5/16 ≈ 31.25%）", 5, 16],
		["占比恰达 30% 边界（15/50 = 30%）", 15, 50],
	])("双条件同时满足触发指引：%s", (_name, removed, oldLineCount) => {
		const summary = buildOverwriteSummary(
			{ removedLines: removed, addedLines: 1 },
			oldLineCount,
		);
		expect(summary).toContain("本次覆写相对原文");
		expect(summary).toContain("memory_edit");
	});

	it.each([
		["小规模覆写删 2 行 < 5（2/10 = 20%）", 2, 10],
		["删 4 行占比够但不达行数下限（4/10 = 40%）", 4, 10],
	])("单条件不足不触发指引：%s", (_name, removed, oldLineCount) => {
		const summary = buildOverwriteSummary(
			{ removedLines: removed, addedLines: 1 },
			oldLineCount,
		);
		expect(summary).not.toContain("memory_edit");
		expect(summary).toContain(`-${removed} 行`);
	});

	it("占比防误报：3 行文件删 1 行 = 33% 但 < 5 行不触发（完整链路）", () => {
		const oldContent = lines("a", "b", "c");
		const diff = computeOverwriteDiff(oldContent, lines("a", "b"));
		expect(diff).toEqual({ removedLines: 1, addedLines: 0 });
		const summary = buildOverwriteSummary(diff, 3);
		expect(summary).not.toContain("memory_edit");
		expect(summary).toBe("本次覆写相对原文 -1 行 / +0 行");
	});

	it("原文 0 行时占比记 0，不触发指引", () => {
		const summary = buildOverwriteSummary(
			{ removedLines: OVERWRITE_HINT_MIN_LINES, addedLines: 1 },
			0,
		);
		expect(summary).not.toContain("memory_edit");
	});

	it("阈值常量单源导出（设计 D1：5 行 + 30%）", () => {
		expect(OVERWRITE_HINT_MIN_LINES).toBe(5);
		expect(OVERWRITE_HINT_RATIO).toBe(0.3);
	});
});
