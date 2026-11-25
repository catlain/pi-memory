/**
 * word-entry 单元测试 — 双载体词目解析矩阵 + NTFS 冒烟（Round 1 Blocker 回归门）
 */
import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { FACETS, parseWordEntry, facetOrigin } from "../lib/word-entry";

describe("FACETS 受控封闭集", () => {
	it("五类小写 facet", () => {
		expect([...FACETS].sort()).toEqual(["behavior", "domain", "entity", "pitfall", "tech"]);
	});
});

describe("parseWordEntry 文件名形（facet-主词，= 分隔同义）", () => {
	it("单一主词", () => {
		expect(parseWordEntry("tech-duckdb", "filename")).toEqual({ facet: "tech", word: "duckdb", forms: ["duckdb"] });
	});
	it("主词 + 同义（主词也在 forms 内）", () => {
		expect(parseWordEntry("domain-子代理=subagent", "filename")).toEqual({
			facet: "domain",
			word: "子代理",
			forms: ["子代理", "subagent"],
		});
	});
	it("多同义", () => {
		expect(parseWordEntry("tech-a=b=c", "filename")).toEqual({ facet: "tech", word: "a", forms: ["a", "b", "c"] });
	});
	it("跨载体混形：| 作同义分隔（S2 输出容错）也归一到同一词目", () => {
		expect(parseWordEntry("domain-子代理|subagent", "filename")).toEqual({
			facet: "domain",
			word: "子代理",
			forms: ["子代理", "subagent"],
		});
	});
	it("大小写不敏感识别前缀，主词保留原样", () => {
		expect(parseWordEntry("Tech-DuckDB", "filename")).toEqual({ facet: "tech", word: "DuckDB", forms: ["DuckDB"] });
	});
});

describe("parseWordEntry frontmatter 形（facet:主词，| 分隔同义）", () => {
	it("单一主词", () => {
		expect(parseWordEntry("tech:vitest", "frontmatter")).toEqual({ facet: "tech", word: "vitest", forms: ["vitest"] });
	});
	it("主词 + 同义", () => {
		expect(parseWordEntry("domain:子代理|subagent", "frontmatter")).toEqual({
			facet: "domain",
			word: "子代理",
			forms: ["子代理", "subagent"],
		});
	});
	it("frontmatter 形内 = 也作同义分隔（容错）", () => {
		expect(parseWordEntry("tech:a=b", "frontmatter")).toEqual({ facet: "tech", word: "a", forms: ["a", "b"] });
	});
});

describe("parseWordEntry legacy 回退（facet=null 保留全形）", () => {
	it("无前缀词原样", () => {
		expect(parseWordEntry("windows", "filename")).toEqual({ facet: null, word: "windows", forms: ["windows"] });
		expect(parseWordEntry("windows", "frontmatter")).toEqual({ facet: null, word: "windows", forms: ["windows"] });
	});
	it("非法 facet 前缀 → 整词 legacy（不炸不丢）", () => {
		expect(parseWordEntry("foo:bar", "frontmatter")).toEqual({ facet: null, word: "foo:bar", forms: ["foo:bar"] });
		expect(parseWordEntry("foo-bar", "filename")).toEqual({ facet: null, word: "foo-bar", forms: ["foo-bar"] });
	});
	it("跨 facet 同义非法 → 整词 legacy", () => {
		expect(parseWordEntry("domain:子代理|tech:subagent", "frontmatter")).toEqual({
			facet: null,
			word: "domain:子代理|tech:subagent",
			forms: ["domain:子代理|tech:subagent"],
		});
		expect(parseWordEntry("domain-子代理=tech-subagent", "filename")).toEqual({
			facet: null,
			word: "domain-子代理=tech-subagent",
			forms: ["domain-子代理=tech-subagent"],
		});
	});
	it("同 facet 同义段带前缀 → 剥前缀取词", () => {
		expect(parseWordEntry("domain:子代理|domain:sub", "frontmatter")).toEqual({
			facet: "domain",
			word: "子代理",
			forms: ["子代理", "sub"],
		});
	});
	it("载体语法不匹配（origin 传错）→ legacy 原样", () => {
		expect(parseWordEntry("tech:vitest", "filename")).toEqual({ facet: null, word: "tech:vitest", forms: ["tech:vitest"] });
		expect(parseWordEntry("tech-duckdb", "frontmatter")).toEqual({ facet: null, word: "tech-duckdb", forms: ["tech-duckdb"] });
	});
	it("空主词（tech- / tech-=）→ legacy", () => {
		expect(parseWordEntry("tech-", "filename")).toEqual({ facet: null, word: "tech-", forms: ["tech-"] });
	});
});

describe("facetOrigin 形态判别", () => {
	it("facet- → filename / facet: → frontmatter / 其余 null", () => {
		expect(facetOrigin("tech-duckdb")).toBe("filename");
		expect(facetOrigin("Domain:子代理")).toBe("frontmatter");
		expect(facetOrigin("windows")).toBeNull();
		expect(facetOrigin("foo:bar")).toBeNull();
		expect(facetOrigin("tech")).toBeNull();
	});
});

describe("NTFS 冒烟：带 facet 前缀 kw 段的文件名写读往返（Round 1 Blocker 回归门）", () => {
	it("writeFileSync + readdirSync 往返无损", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wordentry-ntfs-"));
		try {
			const name = "topic--tech-duckdb,domain-大表操作.md";
			const p = path.join(dir, name);
			fs.writeFileSync(p, "# t");
			const listed = fs.readdirSync(dir);
			expect(listed).toContain(name); // NTFS 上写读往返原样保留（不吞词、不变形）
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});
