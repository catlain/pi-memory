/**
 * keyword-taxonomy 写入侧校验集成测试（memory-write-guard tasks 4.3 升硬改写）
 * 走 memory_update execute 验证升硬校验「不落盘」：
 * - 非法 facet / 非法字符 / 缺前缀（升硬）/ topic 非 ASCII（升硬）/ kw 超 5（升硬）→ ❌ 不落盘
 * - 受控 facet 词 → ✅ 落盘
 * 单元层（checkKeywordFacets 纯函数）见 writer-taxonomy.test.ts。
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "kw-taxonomy-integration-"));

function l2Dir(cwd: string): string {
	return path.join(cwd, ".pi", "memory");
}

let memoryUpdateExecute: Function | null = null;

async function getMemoryUpdate(): Promise<Function> {
	if (memoryUpdateExecute) return memoryUpdateExecute!;
	const registerTool = vi.fn();
	const on = vi.fn();
	const mod = await import("../index");
	mod.default({ registerTool, on, registerCommand: vi.fn() } as any);
	memoryUpdateExecute = registerTool.mock.calls.find(
		(c: any[]) => c[0].name === "memory_update",
	)![0].execute;
	return memoryUpdateExecute!;
}

beforeEach(() => {
	for (const e of fs.readdirSync(TMP_DIR)) {
		const p = path.join(TMP_DIR, e);
		if (fs.statSync(p).isDirectory()) {
			fs.rmSync(p, { recursive: true, force: true });
		} else {
			fs.unlinkSync(p);
		}
	}
});

afterAll(() => {
	fs.rmSync(TMP_DIR, { recursive: true, force: true });
});

describe("memory_update — kw 段校验集成（不落盘验证）", () => {
	it("非法 facet（foo:bar）→ 返回错误且文件不落盘", async () => {
		const cwd = TMP_DIR;
		const execute = await getMemoryUpdate();
		const result = await execute(
			"id",
			{ fileName: "topic--foo:bar,x.md", content: "# T\n内容", scope: "L2" },
			undefined,
			undefined,
			{ cwd },
		);
		expect(result.content[0].text).toContain("❌");
		expect(result.content[0].text).toContain("tech / domain / entity / behavior / pitfall");
		expect(fs.existsSync(path.join(l2Dir(cwd), "topic--foo:bar,x.md"))).toBe(false);
	});

	it("非法 facet（foo-bar）→ 返回错误且文件不落盘", async () => {
		const cwd = TMP_DIR;
		const execute = await getMemoryUpdate();
		const result = await execute(
			"id",
			{ fileName: "topic--foo-bar,x.md", content: "# T\n内容", scope: "L2" },
			undefined,
			undefined,
			{ cwd },
		);
		expect(result.content[0].text).toContain("❌");
		expect(fs.existsSync(path.join(l2Dir(cwd), "topic--foo-bar,x.md"))).toBe(false);
	});

	it("kw 含 `|`（tech-a|b）→ 返回错误且文件不落盘", async () => {
		const cwd = TMP_DIR;
		const execute = await getMemoryUpdate();
		const result = await execute(
			"id",
			{ fileName: "topic--tech-a|b.md", content: "# T\n内容", scope: "L2" },
			undefined,
			undefined,
			{ cwd },
		);
		expect(result.content[0].text).toContain("❌");
		expect(result.content[0].text).toContain("`|`");
		expect(fs.existsSync(path.join(l2Dir(cwd), "topic--tech-a|b.md"))).toBe(false);
	});

	it("全 legacy 词 → 拒绝且文件不落盘（升硬改写，原为落盘成功 + legacy 指引）", async () => {
		const cwd = TMP_DIR;
		const execute = await getMemoryUpdate();
		const result = await execute(
			"id",
			{ fileName: "topic--git,lint.md", content: "# T\n内容", scope: "L2" },
			undefined,
			undefined,
			{ cwd },
		);
		expect(result.content[0].text).toContain("❌");
		expect(result.content[0].text).toContain("git"); // 点名缺前缀 kw
		expect(result.content[0].text).toContain("tech / domain / entity / behavior / pitfall");
		expect(fs.existsSync(path.join(l2Dir(cwd), "topic--git,lint.md"))).toBe(false);
	});

	it("topic 非 ASCII → 返回错误且文件不落盘（升硬新增）", async () => {
		const cwd = TMP_DIR;
		const execute = await getMemoryUpdate();
		const result = await execute(
			"id",
			{ fileName: "记忆路由--tech-duckdb.md", content: "# T\n内容", scope: "L2" },
			undefined,
			undefined,
			{ cwd },
		);
		expect(result.content[0].text).toContain("❌");
		expect(result.content[0].text).toContain("非 ASCII");
		expect(fs.existsSync(path.join(l2Dir(cwd), "记忆路由--tech-duckdb.md"))).toBe(false);
	});

	it("kw 超 5（6 条）→ 返回错误且文件不落盘（升硬新增）", async () => {
		const cwd = TMP_DIR;
		const execute = await getMemoryUpdate();
		const fileName = "topic--tech-a,tech-b,tech-c,tech-d,tech-e,tech-f.md";
		const result = await execute(
			"id",
			{ fileName, content: "# T\n内容", scope: "L2" },
			undefined,
			undefined,
			{ cwd },
		);
		expect(result.content[0].text).toContain("❌");
		expect(result.content[0].text).toContain("上限");
		expect(fs.existsSync(path.join(l2Dir(cwd), fileName))).toBe(false);
	});

	it("受控 facet 词 → 落盘成功", async () => {
		const cwd = TMP_DIR;
		const execute = await getMemoryUpdate();
		const result = await execute(
			"id",
			{ fileName: "topic--tech-duckdb.md", content: "# T\n内容", scope: "L2" },
			undefined,
			undefined,
			{ cwd },
		);
		expect(result.content[0].text).toContain("✅");
		expect(result.content[0].text).not.toContain("❌");
		expect(fs.existsSync(path.join(l2Dir(cwd), "topic--tech-duckdb.md"))).toBe(true);
	});
});
