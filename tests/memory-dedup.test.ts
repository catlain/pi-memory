import { describe, expect, it } from "vitest";
import {
	auditNearDuplicates,
	DEDUP_REPORT_LIMIT,
	type DedupEntry,
	type DedupPair,
} from "../lib/memory-dedup";

function entry(fileName: string, topic: string, keywords: string[]): DedupEntry {
	return { fileName, topic, keywords };
}

// ── 分级与候选判定：冲突级（topic 全等 / kw 重叠 ≥3）在前，近重复候选（共享 1–2 kw）在后 ──

interface GradeExpect {
	cand: number;
	conf: number;
	shared: string[] | null;
}

const gradedCases: Array<[string, DedupEntry, DedupEntry, GradeExpect]> = [
	[
		"共享 2 kw 落近重复候选",
		entry("a.md", "ta", ["k1", "k2"]),
		entry("b.md", "tb", ["k1", "k2"]),
		{ cand: 1, conf: 0, shared: ["k1", "k2"] },
	],
	[
		"共享 1 kw 落近重复候选",
		entry("a.md", "ta", ["k1"]),
		entry("b.md", "tb", ["k1"]),
		{ cand: 1, conf: 0, shared: ["k1"] },
	],
	[
		"共享 3 kw 落冲突级",
		entry("a.md", "ta", ["k1", "k2", "k3"]),
		entry("b.md", "tb", ["k1", "k2", "k3"]),
		{ cand: 0, conf: 1, shared: ["k1", "k2", "k3"] },
	],
	[
		"共享 4 kw 落冲突级（达冲突阈值不计入近重复候选）",
		entry("a.md", "ta", ["k1", "k2", "k3", "k4"]),
		entry("b.md", "tb", ["k1", "k2", "k3", "k4"]),
		{ cand: 0, conf: 1, shared: ["k1", "k2", "k3", "k4"] },
	],
	[
		"topic 全等落冲突级（kw 零共享）",
		entry("a.md", "same", []),
		entry("b.md", "same", []),
		{ cand: 0, conf: 1, shared: [] },
	],
	[
		"topic 大小写不等不算全等（conflict-detect 同口径 ===）",
		entry("a.md", "Alpha", []),
		entry("b.md", "alpha", []),
		{ cand: 0, conf: 0, shared: null },
	],
	[
		"无共享且 topic 不等则无候选",
		entry("a.md", "ta", ["k1"]),
		entry("b.md", "tb", ["k2"]),
		{ cand: 0, conf: 0, shared: null },
	],
];

describe("auditNearDuplicates 分级与候选判定", () => {
	it.each(gradedCases)("%s", (_name, a, b, exp) => {
		const r = auditNearDuplicates([a, b]);
		expect(r.total).toBe(exp.cand + exp.conf);
		expect(r.candidates.length).toBe(exp.cand);
		expect(r.conflicts.length).toBe(exp.conf);
		expect(r.truncated).toBe(false);
		if (exp.shared) {
			const pair: DedupPair | undefined = exp.conf ? r.conflicts[0] : r.candidates[0];
			expect(pair?.shared).toEqual(exp.shared);
		}
	});

	it.each([
		["空清单零候选", [] as DedupEntry[], 0],
		["单文件无对", [entry("a.md", "ta", ["k1"])], 0],
	])("边界：%s", (_name, es, total) => {
		const r = auditNearDuplicates(es);
		expect(r.total).toBe(total);
		expect(r.candidates.length).toBe(0);
		expect(r.conflicts.length).toBe(0);
	});
});

// ── 排序三键：交集大小降序 → 共享词稀缺度升序（多词取最小对频）→ 文件名字典序 ──

describe("auditNearDuplicates 排序", () => {
	it("交集降序优先于文件名字典序", () => {
		const r = auditNearDuplicates([
			entry("a.md", "ta", ["k1"]),
			entry("b.md", "tb", ["k1"]),
			entry("c.md", "tc", ["k2", "k3"]),
			entry("d.md", "td", ["k2", "k3"]),
		]);
		expect(r.candidates[0]).toEqual({
			fileA: "c.md",
			fileB: "d.md",
			shared: ["k2", "k3"],
			conflict: false,
		});
		expect(r.candidates[1]?.fileA).toBe("a.md");
	});

	it("共享 2 词按对频最小值升序：万金油+稀缺词对先于双万金油词对", () => {
		const r = auditNearDuplicates([
			entry("f1.md", "t1", ["oil", "rare"]),
			entry("f2.md", "t2", ["oil", "rare"]),
			entry("f3.md", "t3", ["oil", "oil2"]),
			entry("f4.md", "t4", ["oil", "oil2"]),
			entry("f5.md", "t5", ["oil2", "oil"]),
		]);
		// 对频：oil=10（全部对）、oil2=3、rare=1；P12=min(10,1)=1 < P34/P35/P45=min(10,3)=3
		expect(r.candidates[0]).toMatchObject({ fileA: "f1.md", fileB: "f2.md" });
		// 同稀缺度并列对落文件名字典序
		expect(r.candidates[1]).toMatchObject({ fileA: "f3.md", fileB: "f4.md" });
		expect(r.candidates[2]).toMatchObject({ fileA: "f3.md", fileB: "f5.md" });
		expect(r.candidates[3]).toMatchObject({ fileA: "f4.md", fileB: "f5.md" });
	});
});

// ── 截断与 total ──

describe("auditNearDuplicates 截断", () => {
	it("超 20 对截断并注明 total", () => {
		const es = Array.from({ length: 7 }, (_, i) =>
			entry(`f${i + 1}.md`, `t${i + 1}`, ["common", `w${i + 1}`]),
		);
		const r = auditNearDuplicates(es);
		expect(r.total).toBe(21);
		expect(r.truncated).toBe(true);
		expect(r.candidates.length).toBe(DEDUP_REPORT_LIMIT);
		expect(r.conflicts.length).toBe(0);
		const kept = [...r.conflicts, ...r.candidates];
		const last = kept[kept.length - 1];
		expect(last).toMatchObject({ fileA: "f5.md", fileB: "f7.md" });
	});

	it("20 对整不截断", () => {
		const es = Array.from({ length: 6 }, (_, i) =>
			entry(`f${i + 1}.md`, `t${i + 1}`, ["common", `w${i + 1}`]),
		);
		const r = auditNearDuplicates(es);
		expect(r.total).toBe(15);
		expect(r.truncated).toBe(false);
		expect(r.candidates.length).toBe(15);
	});
});

// ── kw 归一：剥 facet 前缀与同义段（= 首形态）、主词小写（单源 parseWordEntry） ──

const normCases: Array<[string, string[], string[], string[]]> = [
	["大小写归一：Tech-Npm 与 tech-npm 等价", ["Tech-Npm"], ["tech-npm"], ["npm"]],
	["同义段取主词：domain-x=syn 与 x 等价", ["domain-x=syn"], ["x"], ["x"]],
	["facet 前缀剥离：tech-y 与 y 等价", ["tech-y"], ["y"], ["y"]],
	["legacy 词（无 facet 前缀）小写原样归一", ["Foo-Bar"], ["foo-bar"], ["foo-bar"]],
];

describe("kw 归一", () => {
	it.each(normCases)("%s", (_name, kwsA, kwsB, shared) => {
		const r = auditNearDuplicates([entry("a.md", "ta", kwsA), entry("b.md", "tb", kwsB)]);
		expect(r.candidates.length).toBe(1);
		expect(r.candidates[0]?.shared).toEqual(shared);
	});
});
