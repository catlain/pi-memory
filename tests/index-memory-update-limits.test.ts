/**
 * memory_update execute 测试 — 文件数限制 / scope 与警告
 *
 * 拆分说明：原 index-memory-update.test.ts 396 行（>300 阈值）拆为四份，
 * 本文件承接「文件数限制」「scope 与警告」两个 describe。共享夹具见 tests/helpers/memory-update-fixture.ts。
 * 注：execute 写入载体的 kw 段已按 memory-write-guard 升硬后的合规形态（facet 前缀）书写；
 * fs 直写的预置文件不走写入校验，保留原样。
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { cleanDir, getMemoryUpdate, l2Dir } from "./helpers/memory-update-fixture";

const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "mem-update-test-limits-"));

beforeEach(() => {
	cleanDir(TMP_DIR);
});

afterAll(() => {
	fs.rmSync(TMP_DIR, { recursive: true, force: true });
});

describe("memory_update execute — 文件数限制", () => {
	it("拒绝超过文件数硬限制", async () => {
		const cwd = TMP_DIR;
		fs.mkdirSync(l2Dir(cwd), { recursive: true });
		for (let i = 0; i < 80; i++) {
			fs.writeFileSync(
				path.join(l2Dir(cwd), `file${i}--a.md`),
				`# File ${i}\n`,
				"utf-8",
			);
		}

		const execute = await getMemoryUpdate();
		const result = await execute(
			"id",
			{ fileName: "overflow--tech-new.md", content: "# New\n内容", scope: "L2" },
				undefined,
				undefined,
			{ cwd },
		);
		expect(result.content[0].text).toContain("❌");
		expect(result.content[0].text).toContain("硬限制");
	});

	it("覆盖已有文件不触发文件数硬限制", async () => {
		const cwd = TMP_DIR;
		fs.mkdirSync(l2Dir(cwd), { recursive: true });
		for (let i = 0; i < 80; i++) {
			fs.writeFileSync(
				path.join(l2Dir(cwd), `file${i}--tech-a.md`),
				`# File ${i}\n`,
				"utf-8",
			);
		}

		const execute = await getMemoryUpdate();
		const result = await execute(
			"id",
			{ fileName: "file0--tech-a.md", content: "# Updated\n新内容", scope: "L2" },
			undefined,
			undefined,
			{ cwd },
		);
		expect(result.content[0].text).toContain("✅");
	});
});

describe("memory_update execute — scope 与警告", () => {
	it("默认 scope 为 L2", async () => {
		const cwd = TMP_DIR;
		const execute = await getMemoryUpdate();
		const result = await execute(
			"id",
			{ fileName: "default--tech-scope.md", content: "# Default\n内容" },
			undefined,
			undefined,
			{ cwd },
		);
		expect(result.content[0].text).toContain("✅");
		expect(fs.existsSync(l2Dir(cwd))).toBe(true);
	});

	it("文件数接近软限制时提示", async () => {
		const cwd = TMP_DIR;
		fs.mkdirSync(l2Dir(cwd), { recursive: true });
		for (let i = 0; i < 22; i++) {
			fs.writeFileSync(
				path.join(l2Dir(cwd), `file${i}--x.md`),
				`# File ${i}\n`,
				"utf-8",
			);
		}

		const execute = await getMemoryUpdate();
		const result = await execute(
			"id",
			{ fileName: "hinttest--tech-a.md", content: "# Hint\n内容", scope: "L2" },
			undefined,
			undefined,
			{ cwd },
		);
		expect(result.content[0].text).toContain("💡");
	});

	it("文件数超过软限制时严重警告", async () => {
		const cwd = TMP_DIR;
		fs.mkdirSync(l2Dir(cwd), { recursive: true });
		for (let i = 0; i < 26; i++) {
			fs.writeFileSync(
				path.join(l2Dir(cwd), `file${i}--x.md`),
				`# File ${i}\n`,
				"utf-8",
			);
		}

		const execute = await getMemoryUpdate();
		const result = await execute(
			"id",
			{ fileName: "softlimit--tech-test.md", content: "# Soft\n内容", scope: "L2" },
			undefined,
			undefined,
			{ cwd },
		);
		expect(result.content[0].text).toContain("⚠️");
		expect(result.content[0].text).toContain("接近");
	});
});
