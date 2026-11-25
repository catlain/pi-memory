/**
 * keyword-taxonomy 节 1 测试 — kwOf 归一 / 词表展示 / parseKeywords 词目记法 / matchAssets forms 倒排 + legacy 兼容底线
 */
import { describe, it, expect } from "vitest";
import { kwOf, buildVocabulary, parseKeywords, matchAssets } from "../lib/keyword-routing";
import type { KnowledgeAsset } from "../lib/asset-catalog";

const mem = (entry: string): KnowledgeAsset => ({ entry, desc: "" });
const spec = (entry: string, kws?: string[]): KnowledgeAsset => ({ entry, desc: "", ...(kws ? { kws } : {}) });

describe("kwOf facet 词目归一（展示串 = 文件名形主形）", () => {
	it("记忆文件名 kw 段 facet 词 → facet-主词", () => {
		expect(kwOf(mem("memory/topic--tech-duckdb,domain-大表操作.md"))).toEqual(["tech-duckdb", "domain-大表操作"]);
	});
	it("同义词剥离只留主形投影", () => {
		expect(kwOf(mem("memory/topic--domain-子代理=subagent=worker.md"))).toEqual(["domain-子代理"]);
	});
	it("spec frontmatter 形词 → 统一转文件名形展示", () => {
		expect(kwOf(spec("openspec/specs/cap/spec.md", ["tech:vitest", "domain:子代理|subagent"]))).toEqual([
			"tech-vitest",
			"domain-子代理",
		]);
	});
	it("frontmatter 跨 facet 同义非法 → 整词 legacy 保留全形", () => {
		expect(kwOf(spec("openspec/specs/cap/spec.md", ["domain:子代理|tech:subagent"]))).toEqual(["domain:子代理|tech:subagent"]);
	});
});

describe("kwOf legacy 兼容底线（无前缀词行为与现在完全一致）", () => {
	it("spec legacy 词原样", () => {
		expect(kwOf(spec("openspec/specs/cap-a/spec.md", ["foo", "bar"]))).toEqual(["foo", "bar"]);
	});
	it("capability 回退小写化", () => {
		expect(kwOf(spec("openspec/specs/Cap-B/spec.md"))).toEqual(["cap-b"]);
	});
	it("记忆文件名 legacy 词原样（含短词过滤）", () => {
		expect(kwOf(mem("memory/xx--opsx,a,subagent.md"))).toEqual(["opsx", "subagent"]);
	});
});

describe("buildVocabulary：facet 展示串与 legacy 并存（S2 看到的词表）", () => {
	it("facet 主形 + legacy 原样去重", () => {
		const assets = [mem("memory/a--tech-duckdb=vacuum,git.md"), spec("openspec/specs/cap/spec.md", ["domain:子代理|subagent"])];
		expect(buildVocabulary(assets).sort()).toEqual(["domain-子代理", "git", "tech-duckdb"]);
	});
});

describe("parseKeywords 词目记法归一（同义记法不拆碎）", () => {
	it("S2 三种输出形归一到同一主词（同一词目）", () => {
		expect(parseKeywords("tech-duckdb")).toEqual(["duckdb"]);
		expect(parseKeywords("domain-子代理|subagent")).toEqual(["子代理"]);
		expect(parseKeywords("domain:子代理|subagent")).toEqual(["子代理"]);
		expect(parseKeywords("domain-子代理=subagent")).toEqual(["子代理"]);
	});
	it("多词混排：词目归一 + legacy 原样并存", () => {
		expect(parseKeywords("tech-duckdb subagent\nfoo:bar")).toEqual(["duckdb", "subagent", "foo:bar"]);
	});
	it("legacy 行为保持：原样收集 / 无效词丢弃 / 上限", () => {
		expect(parseKeywords("opsx\nsubagent")).toEqual(["opsx", "subagent"]);
		expect(parseKeywords("opsx、a、npm")).toEqual(["opsx", "npm"]);
		expect(parseKeywords("x")).toBeNull();
		expect(parseKeywords("无")).toEqual([]);
		// 无 facet 前缀的含 | token 仍按旧分隔符语义切分
		expect(parseKeywords("a|b")).toBeNull();
	});
});

describe("matchAssets forms 倒排（词目任一形态命中即选中）", () => {
	const subAsset = mem("memory/xx--domain-子代理=subagent.md");
	const techAsset = spec("openspec/specs/cap/spec.md", ["tech:vitest"]);

	it("主词命中", () => {
		expect(matchAssets(["子代理"], [subAsset])).toHaveLength(1);
	});
	it("同义裸词命中（S1 产出变体路径天然覆盖）", () => {
		expect(matchAssets(["subagent"], [subAsset])).toHaveLength(1);
	});
	it("S2 原样输出词表展示串 → 归一后命中（三形同词目）", () => {
		for (const kw of ["domain-子代理", "domain-子代理|subagent", "domain:子代理|subagent"]) {
			expect(matchAssets(parseKeywords(kw) ?? [], [subAsset])).toHaveLength(1);
		}
	});
	it("frontmatter 形资产主词命中", () => {
		expect(matchAssets(["vitest"], [techAsset])).toHaveLength(1);
	});
	it("非命中词不选中", () => {
		expect(matchAssets(["duckdb"], [subAsset, techAsset])).toHaveLength(0);
	});
});

describe("端到端：词表（展示串）→ S2 原样输出 → 归一 → 倒排命中同一资产", () => {
	it("词表词作 S2 输出回环命中", () => {
		const assets = [mem("memory/xx--tech-duckdb=vacuum.md"), mem("memory/yy--git.md")];
		const vocab = buildVocabulary(assets); // ["tech-duckdb", "git"]
		const s2out = vocab.join("\n"); // S2 只输出词库里的原样词
		expect(matchAssets(parseKeywords(s2out) ?? [], assets)).toHaveLength(2);
	});
	it("legacy 资产整词匹配行为不变", () => {
		const a = mem("memory/xx--opsx,subagent.md");
		expect(matchAssets(["opsx"], [a])).toHaveLength(1);
		expect(matchAssets(["unknown"], [a])).toHaveLength(0);
	});
});
