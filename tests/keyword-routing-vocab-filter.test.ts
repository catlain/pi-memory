/**
 * keyword-taxonomy 节 2 — filterByVocabulary S2 白名单过滤（纯函数级）
 *
 * 覆盖任务书 4.1 / 4.2：
 * - 4.1 白名单语义：词表展示形直通（连字符形原样 / legacy 词 / 大小写 / trim），
 *   非展示形丢弃（裸主词 / 裸同义形 / colon 形 / `=` 记法 / 幻觉词 / 空串），
 *   「无」哨兵经滤为空 → parseKeywords null（路由层 fail-open 链路），
 *   S2 违规单行多词经滤重拼接规避行级 slice(0,3)、总数跨行 slice(0,5) 兜底
 * - 4.2 词表外合理词：S2 输出未登记专名被静默丢弃（无报错不路由），登记入词表后恢复
 *
 * 源码事实：lib/keyword-routing.ts filterByVocabulary — 保留 token 为「trim 后原样大小写」，
 * 匹配域 = 词表小写化集合 W（buildVocabulary 只收 kwOf 展示形，裸词/同义形不在 W）。
 */
import { describe, it, expect } from "vitest";
import { filterByVocabulary, parseKeywords } from "../lib/keyword-routing";

// 模拟 buildVocabulary(assets) 输出：连字符展示形 + legacy 词
const vocab = ["domain-子代理", "entity-shepherd", "tech-vitest"];
const legacyVocab = ["opsx", "npm"];

describe("filterByVocabulary — 词表展示形直通（任务书 4.1）", () => {
	it("连字符展示形原样保留（前缀 + 逐行）", () => {
		expect(filterByVocabulary("entity-shepherd\ndomain-子代理", vocab)).toBe("entity-shepherd\ndomain-子代理");
	});

	it("legacy 词原样放行", () => {
		expect(filterByVocabulary("opsx\nnpm", legacyVocab)).toBe("opsx\nnpm");
	});

	it("大小写容错：保留原始大小写（小写化匹配）", () => {
		expect(filterByVocabulary("Entity-Shepherd", ["entity-shepherd"])).toBe("Entity-Shepherd");
	});

	it("空白容错：保留 trim 后 token", () => {
		expect(filterByVocabulary("  entity-shepherd  ", vocab)).toBe("entity-shepherd");
	});

	it("混排：展示形保留、词表外丢弃，顺序不变", () => {
		expect(filterByVocabulary("entity-shepherd\nshepherd\nentity-quantumflux\ndomain-子代理", vocab)).toBe(
			"entity-shepherd\ndomain-子代理",
		);
	});
});

describe("filterByVocabulary — 非展示形丢弃（任务书 4.1）", () => {
	it("裸主词丢弃（entity-shepherd 的主词 shepherd ∉ W）", () => {
		expect(filterByVocabulary("shepherd", vocab)).toBe("");
	});

	it("裸同义形丢弃（domain-子代理 的同义 subagent ∉ W——W 只收展示形）", () => {
		expect(filterByVocabulary("subagent", vocab)).toBe("");
	});

	it("colon 记法丢弃（domain:子代理 ∉ 连字符形词表）", () => {
		expect(filterByVocabulary("domain:子代理", vocab)).toBe("");
	});

	it("含 = 同义记法整 token 丢弃", () => {
		expect(filterByVocabulary("domain-子代理=subagent", vocab)).toBe("");
	});

	it("幻觉词丢弃", () => {
		expect(filterByVocabulary("entity-quantumflux", vocab)).toBe("");
	});

	it("空 raw 返回空串", () => {
		expect(filterByVocabulary("", vocab)).toBe("");
	});
});

describe("filterByVocabulary — 「无」哨兵与 fail-open 链路（任务书 4.1）", () => {
	it("「无」∉ W → 过滤为空串", () => {
		expect(filterByVocabulary("无", vocab)).toBe("");
	});

	it("过滤后空串 → parseKeywords 返回 null（路由层 fail-open：解析失败不路由不报错）", () => {
		expect(parseKeywords(filterByVocabulary("无", vocab))).toBeNull();
		expect(parseKeywords(filterByVocabulary("", vocab))).toBeNull();
	});
});

describe("S2 违规单行多词 → 过滤后重拼接规避行级截断（任务书 4.1 行为变化⑤）", () => {
	const vocab5 = ["behavior-验证", "domain-测试", "entity-openspec", "entity-shepherd", "tech-vitest"];
	const singleLine = "entity-shepherd domain-测试 entity-openspec tech-vitest behavior-验证";

	it("5 个 ∈ W 词同一行：过滤后重拼为 5 行，parseKeywords 全数通过", () => {
		const filtered = filterByVocabulary(singleLine, vocab5);
		expect(filtered).toBe("entity-shepherd\ndomain-测试\nentity-openspec\ntech-vitest\nbehavior-验证");
		expect(parseKeywords(filtered)).toEqual(["shepherd", "测试", "openspec", "vitest", "验证"]);
	});

	it("对照：不经过滤直接解析同一行 → 行级 slice(0,3) 只取 3 个", () => {
		expect(parseKeywords(singleLine)).toEqual(["shepherd", "测试", "openspec"]);
	});

	it("总数兜底：6 词经滤 → 跨行 slice(0,5) 上限 5", () => {
		const vocab6 = [...vocab5, "pitfall-回归"];
		const sixLines = "entity-shepherd\ndomain-测试\nentity-openspec\ntech-vitest\nbehavior-验证\npitfall-回归";
		const filtered = filterByVocabulary(sixLines, vocab6);
		expect(filtered).toBe(sixLines);
		expect(parseKeywords(filtered)).toEqual(["shepherd", "测试", "openspec", "vitest", "验证"]);
	});
});

describe("词表外合理词静默丢弃（任务书 4.2）", () => {
	it("S2 输出未登记专名（entity-deepseek）→ 静默丢弃，链路无报错", () => {
		const filtered = filterByVocabulary("entity-deepseek\nquantumflux", vocab);
		expect(filtered).toBe("");
		// 静默语义：解析为 null（fail-open），不抛错
		expect(parseKeywords(filtered)).toBeNull();
	});

	it("登记入词表后恢复：entity-deepseek 直通并归一为主词", () => {
		const grown = [...vocab, "entity-deepseek"];
		expect(filterByVocabulary("entity-deepseek", grown)).toBe("entity-deepseek");
		expect(parseKeywords(filterByVocabulary("entity-deepseek", grown))).toEqual(["deepseek"]);
	});
});
