/**
 * memory_update execute 测试 — 冲突检测
 *
 * 拆分说明：原 index-memory-update.test.ts 396 行（>300 阈值）拆为四份，
 * 本文件承接「冲突检测」describe。共享夹具见 tests/helpers/memory-update-fixture.ts。
 * 注：重叠计数按原始 kw 字符串精确比对（conflict-detect.ts 无剥前缀）——
 * 预置与写入两侧必须同形态（均带 facet 前缀）才能保持重叠数语义。
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { cleanDir, getMemoryUpdate, l2Dir } from "./helpers/memory-update-fixture";

const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "mem-update-test-conf-"));

beforeEach(() => {
	cleanDir(TMP_DIR);
});

afterAll(() => {
	fs.rmSync(TMP_DIR, { recursive: true, force: true });
});

describe("memory_update execute — 冲突检测", () => {
	it("同 topic 冲突并拒绝", async () => {
		const cwd = TMP_DIR;
		fs.mkdirSync(l2Dir(cwd), { recursive: true });
		fs.writeFileSync(
			path.join(l2Dir(cwd), "coding--git.md"),
			"# Coding\n内容",
			"utf-8",
		);

		const execute = await getMemoryUpdate();
		const result = await execute(
			"id",
			{
				fileName: "coding--tech-new.md",
				content: "# Coding v2\n新内容",
				scope: "L2",
			},
			undefined,
			undefined,
			{ cwd },
		);
		expect(result.content[0].text).toContain("❌");
		expect(result.content[0].text).toContain("冲突");
	});

	it("3+ 关键词重叠冲突并拒绝", async () => {
		const cwd = TMP_DIR;
		fs.mkdirSync(l2Dir(cwd), { recursive: true });
		fs.writeFileSync(
			path.join(l2Dir(cwd), "existing--tech-a,domain-b,entity-c,pitfall-d.md"),
			"# Existing\n内容",
			"utf-8",
		);

		const execute = await getMemoryUpdate();
		const result = await execute(
			"id",
			{ fileName: "new--tech-a,domain-b,entity-c.md", content: "# New\n新内容", scope: "L2" },
			undefined,
			undefined,
			{ cwd },
		);
		expect(result.content[0].text).toContain("❌");
		expect(result.content[0].text).toContain("冲突");
	});

	it("不超过 2 个关键词重叠不会冲突", async () => {
		const cwd = TMP_DIR;
		fs.mkdirSync(l2Dir(cwd), { recursive: true });
		fs.writeFileSync(
			path.join(l2Dir(cwd), "existing--tech-a,domain-b,entity-c,pitfall-d.md"),
			"# Existing\n内容",
			"utf-8",
		);

		const execute = await getMemoryUpdate();
		const result = await execute(
			"id",
			{ fileName: "new--tech-a,domain-b.md", content: "# New\n新内容", scope: "L2" },
			undefined,
			undefined,
			{ cwd },
		);
		expect(result.content[0].text).toContain("✅");
	});
});
