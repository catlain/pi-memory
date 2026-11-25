/**
 * keyword-taxonomy 节 2 写入侧校验测试（任务 2.1）
 * 三态：非法 facet 拒绝 / 缺前缀警告放行 / `|` 与 `:` 文件名拒绝
 * 单元层测 checkKeywordFacets 纯函数；集成层走 memory_update execute 验证「不落盘」。
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { checkKeywordFacets } from "../lib/writer";

const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "kw-taxonomy-test-"));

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

describe("checkKeywordFacets — 非法 facet 前缀拒绝", () => {
	it("非受控前缀 + `:`（foo:bar）→ 拒绝并列出受控五类", () => {
		const r = checkKeywordFacets(["foo:bar"]);
		expect(r.error).toContain("foo");
		expect(r.error).toContain("tech / domain / entity / behavior / pitfall");
		expect(r.error).toContain("重试");
		expect(r.legacyHint).toBeNull();
	});

	it("非受控前缀 + `-`（foo-bar）→ 拒绝并列出受控五类", () => {
		const r = checkKeywordFacets(["foo-bar"]);
		expect(r.error).toContain("「foo」");
		expect(r.error).toContain("tech / domain / entity / behavior / pitfall");
	});

	it("受控 facet 前缀（大小写混合 Tech-DUCKDB）→ 放行", () => {
		const r = checkKeywordFacets(["Tech-DUCKDB"]);
		expect(r.error).toBeNull();
		expect(r.legacyHint).toBeNull();
	});
});

describe("checkKeywordFacets — 文件名非法字符（`|` 与 `:`）拒绝", () => {
	it("kw 含 `|`（tech-a|b 混形）→ 拒绝", () => {
		const r = checkKeywordFacets(["tech-a|b"]);
		expect(r.error).toContain("|");
		expect(r.error).toContain("=");
		expect(r.legacyHint).toBeNull();
	});

	it("受控前缀 + `:`（tech:duckdb frontmatter 形误入文件名）→ 拒绝", () => {
		const r = checkKeywordFacets(["tech:duckdb"]);
		expect(r.error).toContain(":");

	});

	it("无前缀样式但含 `:`（1:2）→ 按字符非法拒绝", () => {
		const r = checkKeywordFacets(["1:2"]);
		expect(r.error).toContain(":");
	});
});

describe("checkKeywordFacets — 缺前缀警告放行（legacy）", () => {
	it("全部无前缀 → 放行 + legacy 迁移提示", () => {
		const r = checkKeywordFacets(["git", "lint", "中文路径"]);
		expect(r.error).toBeNull();
		expect(r.legacyHint).toContain("已按 legacy 格式写入");
		expect(r.legacyHint).toContain("tech-duckdb");
		expect(r.legacyHint).toContain("domain-子代理=subagent");
	});

	it("混合（部分受控前缀 + 部分 legacy）→ 放行且无提示", () => {
		const r = checkKeywordFacets(["tech-duckdb", "git"]);
		expect(r.error).toBeNull();
		expect(r.legacyHint).toBeNull();
	});

	it("空 keywords（无 kw 段）→ 放行且无提示", () => {
		const r = checkKeywordFacets([]);
		expect(r.error).toBeNull();
		expect(r.legacyHint).toBeNull();
	});

	it("同 facet 同义带前缀（domain-子代理=domain-sub）→ 剥前缀容错放行", () => {
		const r = checkKeywordFacets(["domain-子代理=domain-sub"]);
		expect(r.error).toBeNull();
		expect(r.legacyHint).toBeNull();
	});
});

describe("memory_update — kw 段校验三态集成（不落盘验证）", () => {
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

	it("全 legacy 词 → 落盘成功 + 追加 legacy 迁移指引", async () => {
		const cwd = TMP_DIR;
		const execute = await getMemoryUpdate();
		const result = await execute(
			"id",
			{ fileName: "topic--git,lint.md", content: "# T\n内容", scope: "L2" },
			undefined,
			undefined,
			{ cwd },
		);
		expect(result.content[0].text).toContain("✅");
		expect(result.content[0].text).toContain("已按 legacy 格式写入");
		expect(fs.existsSync(path.join(l2Dir(cwd), "topic--git,lint.md"))).toBe(true);
	});

	it("受控 facet 词 → 落盘成功且无迁移指引", async () => {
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
		expect(result.content[0].text).not.toContain("已按 legacy 格式写入");
		expect(fs.existsSync(path.join(l2Dir(cwd), "topic--tech-duckdb.md"))).toBe(true);
	});
});
