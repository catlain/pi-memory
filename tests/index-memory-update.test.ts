/**
 * memory_update execute 测试 — 基本写入 / 安全检查
 *
 * 拆分说明：原 index-memory-update.test.ts 396 行（>300 阈值）拆为四份：
 * 本文件（基本写入/安全检查）、-index（回读验证）、-limits（文件数限制/scope 警告）、
 * -conflicts（冲突检测）。共享夹具见 tests/helpers/memory-update-fixture.ts。
 * 注：kw 段已按 memory-write-guard 升硬后的合规形态（facet 前缀）书写。
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { cleanDir, getMemoryUpdate, l2Dir, l2Index } from "./helpers/memory-update-fixture";

const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "mem-update-test-base-"));

beforeEach(() => {
	cleanDir(TMP_DIR);
});

afterAll(() => {
	fs.rmSync(TMP_DIR, { recursive: true, force: true });
});

describe("memory_update execute — 基本写入", () => {
	it("新建文件成功", async () => {
		const cwd = TMP_DIR;
		const execute = await getMemoryUpdate();
		const result = await execute(
			"id",
			{ fileName: "test--tech-a,domain-b,pitfall-c.md", content: "# Test\n内容", scope: "L2" },
			undefined,
			undefined,
			{ cwd },
		);
		expect(result.content[0].text).toContain("✅");
		expect(result.content[0].text).toContain("新建");

		const filePath = path.join(l2Dir(cwd), "test--tech-a,domain-b,pitfall-c.md");
		expect(fs.existsSync(filePath)).toBe(true);
		expect(fs.readFileSync(filePath, "utf-8")).toContain("内容");
		expect(fs.existsSync(l2Index(cwd))).toBe(true);
	});

	it("覆盖已有文件", async () => {
		const cwd = TMP_DIR;
		fs.mkdirSync(l2Dir(cwd), { recursive: true });
		fs.writeFileSync(
			path.join(l2Dir(cwd), "test--tech-a.md"),
			"# Old\n旧内容",
			"utf-8",
		);

		const execute = await getMemoryUpdate();
		const result = await execute(
			"id",
			{ fileName: "test--tech-a.md", content: "# New\n新内容", scope: "L2" },
			undefined,
			undefined,
			{ cwd },
		);
		expect(result.content[0].text).toContain("✅");
		expect(result.content[0].text).toContain("覆盖");
		expect(
			fs.readFileSync(path.join(l2Dir(cwd), "test--tech-a.md"), "utf-8"),
		).toContain("新内容");
	});
});

describe("memory_update execute — 安全检查", () => {
	it("拒绝路径遍历", async () => {
		const cwd = TMP_DIR;
		const execute = await getMemoryUpdate();
		const result = await execute(
			"id",
			{ fileName: "../../etc/passwd.md", content: "# hack\n", scope: "L2" },
			undefined,
			undefined,
			{ cwd },
		);
		expect(result.content[0].text).toContain("❌");
		expect(result.content[0].text).toContain("不允许包含路径分隔符");
	});

	it("拒绝超过 50KB 的内容", async () => {
		const cwd = TMP_DIR;
		const execute = await getMemoryUpdate();
		const bigContent = "x".repeat(60_000);
		const result = await execute(
			"id",
			{ fileName: "big--tech-file.md", content: bigContent, scope: "L2" },
			undefined,
			undefined,
			{ cwd },
		);
		expect(result.content[0].text).toContain("❌");
		expect(result.content[0].text).toContain("超过");
	});

	it("拒绝超过 200 行的内容", async () => {
		const cwd = TMP_DIR;
		const execute = await getMemoryUpdate();
		const longContent = Array.from({ length: 250 }, (_, i) => `line-${i}`).join(
			"\n",
		);
		const result = await execute(
			"id",
			{ fileName: "long--tech-file.md", content: longContent, scope: "L2" },
			undefined,
			undefined,
			{ cwd },
		);
		expect(result.content[0].text).toContain("❌");
		expect(result.content[0].text).toContain("超过");
	});
});

describe("memory_update execute — 覆写漂移摘要", () => {
	// [用例名, 原文, 新文, 期望删除行数, 期望新增行数, 是否追加 memory_edit 指引]
	const OVERWRITE_CASES: Array<[string, string, string, number, number, boolean]> = [
		["常规覆写：携带漂移摘要、无指引", "# Old\n旧一\n旧二\n保留1\n保留2", "# New\n新一\n保留1\n保留2", 3, 2, false],
		["大规模重写：追加 memory_edit 指引", "keep\n独1\n独2\n独3\n独4\n独5\n独6\n独7\n独8\n独9", "keep\n新1\n新2", 9, 2, true],
		["小规模改写：占比高但删除行数不足不追加指引", "旧1\n旧2\n旧3\n保留", "新1\n新2\n新3\n保留", 3, 3, false],
	];

	it.each(OVERWRITE_CASES)("%s", async (_name, oldContent, content, removed, added, hint) => {
		const cwd = TMP_DIR;
		fs.mkdirSync(l2Dir(cwd), { recursive: true });
		fs.writeFileSync(path.join(l2Dir(cwd), "test--tech-diff.md"), oldContent, "utf-8");
		const execute = await getMemoryUpdate();
		const result = await execute("id", { fileName: "test--tech-diff.md", content, scope: "L2" }, undefined, undefined, { cwd });
		expect(result.isError).toBeFalsy();
		expect(result.content[0].text).toContain(`本次覆写相对原文 -${removed} 行 / +${added} 行`);
		if (hint) expect(result.content[0].text).toContain("memory_edit");
		else expect(result.content[0].text).not.toContain("memory_edit");
	});

	it("新建文件不输出漂移摘要", async () => {
		const cwd = TMP_DIR;
		const execute = await getMemoryUpdate();
		const result = await execute("id", { fileName: "test--tech-fresh.md", content: "# Fresh\n新内容", scope: "L2" }, undefined, undefined, { cwd });
		expect(result.content[0].text).toContain("新建");
		expect(result.content[0].text).not.toContain("本次覆写相对原文");
	});

	it("大规模删除仍写入成功（非阻断）", async () => {
		const cwd = TMP_DIR;
		fs.mkdirSync(l2Dir(cwd), { recursive: true });
		const oldContent = Array.from({ length: 10 }, (_, i) => (i === 0 ? "keep" : `旧${i}`)).join("\n");
		const filePath = path.join(l2Dir(cwd), "test--tech-wipe.md");
		fs.writeFileSync(filePath, oldContent, "utf-8");
		const content = "keep\n新1\n新2";
		const execute = await getMemoryUpdate();
		const result = await execute("id", { fileName: "test--tech-wipe.md", content, scope: "L2" }, undefined, undefined, { cwd });
		expect(result.isError).toBeFalsy();
		expect(result.content[0].text).toContain("✅");
		expect(result.content[0].text).toContain("memory_edit");
		expect(fs.readFileSync(filePath, "utf-8")).toBe(content);
	});
});
