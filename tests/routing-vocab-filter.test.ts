/**
 * keyword-routing-s2-vocab-filter（S2 词表展示形严格白名单，design D1/D2）— 集成链路（judgeBatch 经 maybeTrigger 触发）
 *
 * 覆盖任务书 4.3：
 * - 与既有 two-phase mock 的关键差异：不短路 parse 参数——mock 工厂保留 createJudge
 *   的 parse 链（judge(p) = opts.parse(await mock(p))），mock 返回 S2 的原始字符串
 *   （「展示形 + 裸同义形 + 裸主词」混合、每行一词或违规单行多词），白名单过滤发生在
 *   parse 包装内部，链路真实可断言
 * - S2 输出含裸 subagent / 裸 shepherd → 白名单丢弃后判定依据只含保留词归一命中
 *   （主题「shepherd·子代理」，无 subagent）
 * - 词表外（entity-deepseek 等幻觉词）→ 静默丢弃，无路由无报错
 * - 「无」哨兵 → fail-open 不路由
 * - S2 违规单行多词 → 经滤重拼接规避行级 slice(0,3)，5 词全数命中
 *
 * judgeBatch 为 private：统一经 router.accumulate(长文本) + router.maybeTrigger(piStub) 触发。
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const { topicMock, mapMock, emitMock, settingsStore } = vi.hoisted(() => ({
	topicMock: vi.fn(),
	mapMock: vi.fn(),
	emitMock: vi.fn(),
	settingsStore: { enabled: true, batchChars: 50, includeSpecs: true, judgeModel: "" } as Record<string, unknown>,
}));

vi.mock("@pi-atelier/shared-utils", () => ({
	getEffectiveConfig: () => ({ config: { ...settingsStore } }),
}));

vi.mock("@pi-atelier/shared-utils/judge", () => ({
	// 与 two-phase 短路 mock 不同：保留 parse 链——mock 返回原始字符串，经真实 parse 包装
	// （S1 parseTopicList 剥残渣 / S2 parseMap = parseKeywords(filterByVocabulary(raw, vocab))）
	createJudge: (opts: { label?: string; parse?: (raw: string) => unknown }) => ({
		setContext: vi.fn(),
		judge: async (p: unknown) => opts.parse?.(await (opts?.label === "memory-routing-topics" ? topicMock : mapMock)(p)),
	}),
}));

vi.mock("../lib/asset-catalog", () => ({
	// 词表来自资产 kwOf 归一（buildVocabulary 只收展示形）：entity-shepherd / domain-子代理 /
	// tech-vitest / entity-openspec / behavior-验证；b 资产的 kw 段带 = 同义记法（forms 含
	// subagent），词表里却没有裸 subagent——正是白名单要挡的形态
	collectMemoryAssets: () => [
		{ entry: "memory/a-shepherd--entity-shepherd.md", desc: "shepherd 规则引擎" },
		{ entry: "memory/b-subagent--domain-子代理=subagent.md", desc: "子代理框架" },
		{ entry: "memory/c-vitest--tech-vitest.md", desc: "vitest 测试" },
		{ entry: "memory/d-openspec--entity-openspec.md", desc: "opsx 规格" },
		{ entry: "memory/e-regression--behavior-验证.md", desc: "验证判例" },
	],
	collectSpecAssets: () => [],
}));

import { MemoryRouter } from "../lib/routing";

function piStub() {
	return { events: { emit: emitMock } } as any;
}

const longText = "x".repeat(60);

function assistantMsg(text: string) {
	return { message: { role: "assistant", content: [{ type: "text", text }] } };
}

let router: MemoryRouter;
beforeEach(() => {
	vi.clearAllMocks();
	Object.assign(settingsStore, { enabled: true, batchChars: 50, includeSpecs: true, judgeModel: "" });
	router = new MemoryRouter("/w", { enabled: true, batchChars: 50, includeSpecs: true, judgeModel: "" });
});

describe("S2 白名单过滤集成（parse 链保留）", () => {
	it("混合输出：裸 subagent / 裸 shepherd 被丢弃，判定依据只含保留词归一命中（主题「shepherd·子代理」）", async () => {
		topicMock.mockResolvedValue("1. **shepherd 规则**\n- 子代理架构");
		// S2 原始违规形态：展示形 + 裸同义形 + 裸主词混排，每行一词
		mapMock.mockResolvedValue("entity-shepherd\nsubagent\nshepherd\ndomain-子代理");

		router.accumulate(assistantMsg(longText));
		await router.maybeTrigger(piStub());

		// S1 parse 链真实执行：topicMock 返回带编号/星号的原始行，S2 收到剥残渣后的领域名
		expect(mapMock).toHaveBeenCalledTimes(1);
		const inp = mapMock.mock.calls[0][0] as { question: string; text: string; contextLabel: string };
		expect(inp.text).toBe("shepherd 规则\n子代理架构");
		expect(inp.contextLabel).toContain("→map(shepherd 规则/子代理架构)");
		// 本批词表随 question 注入（闭包捕获）
		expect(inp.question).toContain("entity-shepherd");
		expect(inp.question).toContain("domain-子代理");

		// 判定依据 = 保留词归一命中：shepherd·子代理（若裸 subagent 未滤会是 shepherd·subagent·子代理）
		expect(emitMock).toHaveBeenCalledTimes(1);
		const text = String(emitMock.mock.calls[0][1].text);
		expect(text).toContain("主题「shepherd·子代理」");
		expect(text).not.toContain("subagent·");
		// 命中资产来自保留词（b 资产由「子代理」命中）
		expect(text).toContain("memory/a-shepherd--entity-shepherd.md");
		expect(text).toContain("memory/b-subagent--domain-子代理=subagent.md");
	});

	it("全部词表外（entity-deepseek / quantumflux）→ 静默无路由无报错", async () => {
		topicMock.mockResolvedValue("1. deepseek 接入");
		mapMock.mockResolvedValue("entity-deepseek\nquantumflux");

		router.accumulate(assistantMsg(longText));
		await expect(router.maybeTrigger(piStub())).resolves.toBeUndefined();

		expect(mapMock).toHaveBeenCalledTimes(1);
		expect(emitMock).not.toHaveBeenCalled();
	});

	it("「无」哨兵输出 → 过滤为空 → parseKeywords null → fail-open 不路由", async () => {
		topicMock.mockResolvedValue("1. shepherd 规则");
		mapMock.mockResolvedValue("无");

		router.accumulate(assistantMsg(longText));
		await expect(router.maybeTrigger(piStub())).resolves.toBeUndefined();

		expect(emitMock).not.toHaveBeenCalled();
	});

	it("S2 违规单行多词（5 个 ∈ W 词同一行）→ 经滤重拼接，5 词全数命中不被行级 slice(0,3) 截断", async () => {
		topicMock.mockResolvedValue("1. 测试与规格");
		mapMock.mockResolvedValue("entity-shepherd domain-子代理 entity-openspec tech-vitest behavior-验证");

		router.accumulate(assistantMsg(longText));
		await router.maybeTrigger(piStub());

		expect(emitMock).toHaveBeenCalledTimes(1);
		const text = String(emitMock.mock.calls[0][1].text);
		// 判定依据含全部 5 个主词（不过滤时单行 slice(0,3) 只剩 3 个）
		expect(text).toContain("主题「shepherd·子代理·openspec·vitest·验证」");
	});

	it("S1 全拒（整行「无」哨兵）→ S2 不执行", async () => {
		topicMock.mockResolvedValue("无");

		router.accumulate(assistantMsg(longText));
		await router.maybeTrigger(piStub());

		expect(mapMock).not.toHaveBeenCalled();
		expect(emitMock).not.toHaveBeenCalled();
	});
});
