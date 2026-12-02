/**
 * memory_update execute 测试 — 写入后回读验证（索引一致性）
 *
 * 拆分说明：原 index-memory-update.test.ts 396 行（>300 阈值）拆为四份，
 * 本文件承接「写入后回读验证」describe。共享夹具见 tests/helpers/memory-update-fixture.ts。
 * 注：kw 段已按 memory-write-guard 升硬后的合规形态（facet 前缀）书写。
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { cleanDir, getMemoryUpdate, l2Dir, l2Index } from "./helpers/memory-update-fixture";

const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "mem-update-test-index-"));

beforeEach(() => {
	cleanDir(TMP_DIR);
});

afterAll(() => {
	fs.rmSync(TMP_DIR, { recursive: true, force: true });
});

describe("memory_update execute — 写入后回读验证", () => {
	it("新建文件后 MEMORY.md 索引包含正确条目", async () => {
		const cwd = TMP_DIR;
		const execute = await getMemoryUpdate();
		await execute(
			"id",
			{ fileName: "roundtrip--tech-git,tech-lint.md", content: "# 编码规范\n\n关键词：`git` `lint`\n\n内容", scope: "L2" },
			undefined,
			undefined,
			{ cwd },
		);

		const indexPath = l2Index(cwd);
		expect(fs.existsSync(indexPath)).toBe(true);
		const indexContent = fs.readFileSync(indexPath, "utf-8");
		expect(indexContent).toContain("roundtrip");
		expect(indexContent).toContain("tech-git, tech-lint");
		// 链接列表与表格重复，已移除
		expect(indexContent).not.toContain("- [");

		const filePath = path.join(l2Dir(cwd), "roundtrip--tech-git,tech-lint.md");
		const fileContent = fs.readFileSync(filePath, "utf-8");
		expect(fileContent).toBe("# 编码规范\n\n关键词：`git` `lint`\n\n内容");
	});

	it("覆盖文件后索引仍包含旧条目（不重复）", async () => {
		const cwd = TMP_DIR;
		const memDir = l2Dir(cwd);
		fs.mkdirSync(memDir, { recursive: true });
		fs.writeFileSync(path.join(memDir, "overwrite--tech-a.md"), "# Old\n旧内容", "utf-8");

		const execute = await getMemoryUpdate();
		await execute(
			"id",
			{ fileName: "overwrite--tech-a.md", content: "# New\n新内容", scope: "L2" },
			undefined,
			undefined,
			{ cwd },
		);

		const indexContent = fs.readFileSync(l2Index(cwd), "utf-8");
		// 表格中 topic 只出现一次（覆盖不产生重复条目）
		const occurrences = indexContent.split("overwrite").length - 1;
		expect(occurrences).toBe(1);
	});

	it("多文件写入后索引文件数与实际文件数一致", async () => {
		const cwd = TMP_DIR;
		const execute = await getMemoryUpdate();

		const files = [
			{ name: "multi1--tech-x.md", content: "# M1\n内容1" },
			{ name: "multi2--tech-y.md", content: "# M2\n内容2" },
			{ name: "multi3--tech-z.md", content: "# M3\n内容3" },
		];

		for (const f of files) {
			await execute(
				"id",
				{ fileName: f.name, content: f.content, scope: "L2" },
				undefined,
				undefined,
				{ cwd },
			);
		}

		const indexContent = fs.readFileSync(l2Index(cwd), "utf-8");
		expect(indexContent).toContain("文件清单 (3)");

		const memDir = l2Dir(cwd);
		const mdFiles = fs.readdirSync(memDir).filter((f) => f !== "MEMORY.md");
		expect(mdFiles.length).toBe(3);
	});
});
