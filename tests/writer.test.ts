/**
 * writer.ts 测试 — 索引重建与行数检查
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { rebuildIndex } from "../lib/writer";

const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "memory-writer-test-"));
const INDEX_PATH = path.join(TMP_DIR, "MEMORY.md");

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

describe("rebuildIndex", () => {
	it("空目录不写索引文件", () => {
		rebuildIndex(TMP_DIR, INDEX_PATH, "L2");
		expect(fs.existsSync(INDEX_PATH)).toBe(false);
	});

	it("空目录 + 已有索引文件 → 清空", () => {
		fs.writeFileSync(INDEX_PATH, "old content", "utf-8");
		rebuildIndex(TMP_DIR, INDEX_PATH, "L2");
		expect(fs.readFileSync(INDEX_PATH, "utf-8")).toBe("");
	});

	it("生成正确格式的索引", () => {
		fs.writeFileSync(
			path.join(TMP_DIR, "coding--git,lint.md"),
			"# 编码规范\n\n内容",
			"utf-8",
		);
		fs.writeFileSync(
			path.join(TMP_DIR, "debug--uvicorn.md"),
			"# 调试反模式\n\n内容",
			"utf-8",
		);

		rebuildIndex(TMP_DIR, INDEX_PATH, "L2");
		const content = fs.readFileSync(INDEX_PATH, "utf-8");

		expect(content).toContain("# Project Memory Index (L2)");
		expect(content).toContain("## 文件清单 (2)");
		expect(content).toContain("| coding--git,lint.md | git, lint |");
		expect(content).toContain("| debug--uvicorn.md | uvicorn |");
		// 链接列表与表格重复，已移除
		expect(content).not.toContain("[coding](coding--git,lint.md)");
		expect(content).not.toContain("- [");
	});

	it("跳过 MEMORY.md 文件", () => {
		fs.writeFileSync(path.join(TMP_DIR, "MEMORY.md"), "# Index\n", "utf-8");
		fs.writeFileSync(
			path.join(TMP_DIR, "real--data.md"),
			"# Real\n\n内容",
			"utf-8",
		);

		rebuildIndex(TMP_DIR, INDEX_PATH, "L1");
		const content = fs.readFileSync(INDEX_PATH, "utf-8");

		expect(content).toContain("# Global Memory Index (L1)");
		expect(content).toContain("## 文件清单 (1)");
		expect(content).toContain("| real--data.md | data |");
	});

	it("自动创建父目录", () => {
		const nestedPath = path.join(TMP_DIR, "sub", "dir", "MEMORY.md");
		fs.writeFileSync(path.join(TMP_DIR, "test--a.md"), "# Test\n", "utf-8");
		rebuildIndex(TMP_DIR, nestedPath, "L1");
		expect(fs.existsSync(nestedPath)).toBe(true);
	});
});
