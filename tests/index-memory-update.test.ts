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
