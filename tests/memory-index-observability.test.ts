/**
 * memory_index 可观测性输出测试 — 天龄列 + 近重复审计段
 *
 * change memory-index-observability（设计 D2/D3/D4）：
 * - D3 天龄列：只进动态输出，逐文件 fs.stat mtime；MEMORY.md 重建格式零变更
 * - D4 STALE_DAYS=90：天龄 ≥ 90 带 ⚠️（维护天龄，非内容年龄）
 * - D2 审计段：输出尾部按所查层各自独立审计（跨层不比较），
 *   冲突级在前 / 无候选单行 / 超限注明候选总对数
 *
 * L1 隔离：vi.mock("../lib/types") 重定向 AGENT_DIR 到临时目录（先例 index-update-l1.test.ts）。
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ── hoisted 临时目录：AGENT_DIR 隔离 L1 + 独立 cwd 隔离 L2 ──
const { TEST_AGENT_DIR, TEST_CWD } = vi.hoisted(() => {
	const f = require("node:fs");
	const p = require("node:path");
	const o = require("node:os");
	const agent = f.mkdtempSync(p.join(o.tmpdir(), "mem-obs-agent-"));
	f.mkdirSync(p.join(agent, "memory"), { recursive: true });
	const cwd = f.mkdtempSync(p.join(o.tmpdir(), "mem-obs-cwd-"));
	return { TEST_AGENT_DIR: agent, TEST_CWD: cwd };
});

vi.mock("../lib/types", () => ({
	AGENT_DIR: TEST_AGENT_DIR,
	MAX_FILE_LINES: 200,
	MAX_MERGED_LINES: 400,
	HARD_FILE_LIMIT: 80,
	SOFT_FILE_LIMIT: 25,
	HINT_FILE_LIMIT: 20,
}));

const l1Dir = path.join(TEST_AGENT_DIR, "memory");
const l2Dir = path.join(TEST_CWD, ".pi", "memory");
const DAY = 86400000;

let memoryIndexExecute: Function | null = null;
async function getMemoryIndex(): Promise<Function> {
	if (memoryIndexExecute) return memoryIndexExecute!;
	const registerTool = vi.fn();
	const mod = await import("../index");
	mod.default({ registerTool, on: vi.fn(), registerCommand: vi.fn() } as any);
	memoryIndexExecute = registerTool.mock.calls.find(
		(c: any[]) => c[0].name === "memory_index",
	)![0].execute;
	return memoryIndexExecute!;
}

async function runIndex(scope: string): Promise<string> {
	const execute = await getMemoryIndex();
	const result = await execute("id", { scope }, undefined, undefined, {
		cwd: TEST_CWD,
	});
	return result.content[0].text as string;
}

beforeEach(() => {
	for (const dir of [l1Dir, l2Dir]) {
		fs.mkdirSync(dir, { recursive: true });
		for (const name of fs.readdirSync(dir)) {
			fs.rmSync(path.join(dir, name), { recursive: true, force: true });
		}
	}
	fs.rmSync(path.join(TEST_AGENT_DIR, "MEMORY.md"), { force: true });
});

afterEach(() => {
	vi.useRealTimers();
});

afterAll(() => {
	for (const dir of [TEST_AGENT_DIR, TEST_CWD]) {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

// ── 天龄列（设计 D3/D4）────────────────────────────────────

describe("memory_index 天龄列", () => {
	it.each([
		[5, false],
		[89, false],
		[90, true],
		[120, true],
	])("天龄 %i 天 → 陈旧标记=%s（L2 统一适用）", async (days, stale) => {
		fs.writeFileSync(path.join(l2Dir, "fresh--a.md"), "# Fresh\n内容", "utf-8");
		vi.useFakeTimers({ toFake: ["Date"] });
		// 10 分钟缓冲：吸收 Date.now()（整数毫秒）与 mtime 亚毫秒精度的时序抖动，
		// 使 floor((now-mtime)/DAY) 精确等于 days（缓冲 ≪ 1 天，不影响 89/90 边界）
		vi.setSystemTime(new Date(Date.now() + days * DAY + 600000));
		const text = await runIndex("L2");
		expect(text).toContain("距上次写入（天）"); // 表头
		const row = text.split("\n").find((line) => line.includes("fresh"));
		expect(row).toContain(stale ? `| ${days} ⚠️ |` : `| ${days} |`);
	});

	it("工具 description 声明输出信号（列头 / 审计段）与用途", async () => {
		const registerTool = vi.fn();
		const mod = await import("../index");
		mod.default({ registerTool, on: vi.fn(), registerCommand: vi.fn() } as any);
		const tool = registerTool.mock.calls.find(
			(c: any[]) => c[0].name === "memory_index",
		)![0];
		expect(tool.description).toContain("距上次写入（天）");
		expect(tool.description).toContain("≥ 90 天标 ⚠️");
		expect(tool.description).toContain("近重复审计段");
		expect(tool.description).toContain("查陈旧记忆、找近重复候选");
	});
});

// ── 近重复审计段（设计 D2 / spec 存量近重复审计）───────────

describe("memory_index 近重复审计段", () => {
	it("近重复候选：列出双方文件名与共享关键词；审计只报不合", async () => {
		fs.writeFileSync(path.join(l2Dir, "pair-a--x,y.md"), "# A\n内容", "utf-8");
		fs.writeFileSync(path.join(l2Dir, "pair-b--x,y.md"), "# B\n内容", "utf-8");
		const text = await runIndex("L2");
		expect(text).toContain("## 近重复审计 — L2");
		expect(text).toContain(
			"近重复候选：pair-a--x,y.md ↔ pair-b--x,y.md（共享 kw: x, y）",
		);
		expect(fs.existsSync(path.join(l2Dir, "pair-a--x,y.md"))).toBe(true);
		expect(fs.existsSync(path.join(l2Dir, "pair-b--x,y.md"))).toBe(true);
	});

	it("冲突级异常（topic 全等）优先列出", async () => {
		fs.writeFileSync(path.join(l2Dir, "dup--m.md"), "# Dup\n内容", "utf-8");
		fs.writeFileSync(path.join(l2Dir, "dup--n.md"), "# Dup\n内容", "utf-8");
		const text = await runIndex("L2");
		expect(text).toContain("冲突级异常：dup--m.md ↔ dup--n.md（topic 全等）");
		const conflictIdx = text.indexOf("冲突级异常");
		const candidateIdx = text.indexOf("近重复候选：");
		expect(conflictIdx).toBeGreaterThan(-1);
		expect(candidateIdx === -1 || conflictIdx < candidateIdx).toBe(true);
	});

	it("无候选时输出单行说明", async () => {
		fs.writeFileSync(path.join(l2Dir, "solo--a.md"), "# Solo\n内容", "utf-8");
		const text = await runIndex("L2");
		expect(text).toContain("## 近重复审计 — L2");
		expect(text).toContain("无近重复候选。");
	});

	it("超限时截断并注明候选总对数（7 文件全共享 kw → C(7,2)=21 对）", async () => {
		for (let i = 1; i <= 7; i++) {
			fs.writeFileSync(
				path.join(l2Dir, `f${i}--z.md`),
				`# F${i}\n内容`,
				"utf-8",
			);
		}
		const text = await runIndex("L2");
		expect(text).toContain("候选总对数 21");
		expect(text).toContain("已截断为前 20 对");
	});

	it("L1 与 L2 各自独立审计，不产生跨层候选对", async () => {
		fs.writeFileSync(path.join(l1Dir, "l1f--x.md"), "# L1F\n内容", "utf-8");
		fs.writeFileSync(path.join(l2Dir, "l2f--x.md"), "# L2F\n内容", "utf-8");
		const text = await runIndex("all");
		expect(text).toContain("## 近重复审计 — L1");
		expect(text).toContain("## 近重复审计 — L2");
		expect(text).toContain("无近重复候选。"); // 两层各 1 文件，层内无对
		expect(text).not.toContain("l1f--x.md ↔ l2f--x.md");
	});
});

// ── MEMORY.md 格式零变更（设计 D3）─────────────────────────

describe("memory_index MEMORY.md 重建", () => {
	it("重建前后逐字节一致，保持 | # | 文件 | 关键词 | 表头且无时间列", async () => {
		fs.writeFileSync(path.join(l2Dir, "m1--k1,k2.md"), "# M1\n内容", "utf-8");
		fs.writeFileSync(path.join(l2Dir, "m2--k2.md"), "# M2\n内容", "utf-8");
		fs.writeFileSync(path.join(l1Dir, "ml1--ka.md"), "# ML1\n内容", "utf-8");
		const l1IndexPath = path.join(TEST_AGENT_DIR, "MEMORY.md");
		const l2IndexPath = path.join(l2Dir, "MEMORY.md");
		await runIndex("all"); // 第一次：触发两层 rebuildIndex
		const before1 = fs.readFileSync(l1IndexPath, "utf-8");
		const before2 = fs.readFileSync(l2IndexPath, "utf-8");
		await runIndex("all"); // 第二次：文件集合无增删改，重建应幂等
		expect(fs.readFileSync(l1IndexPath, "utf-8")).toBe(before1);
		expect(fs.readFileSync(l2IndexPath, "utf-8")).toBe(before2);
		expect(before2).toContain("| # | 文件 | 关键词 |");
		expect(before2).not.toContain("距上次写入（天）"); // 时间列只进动态输出，不进 MEMORY.md
	});
});
