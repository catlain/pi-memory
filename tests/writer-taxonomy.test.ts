/**
 * keyword-taxonomy 写入侧校验单元测试（原任务 2.1；memory-write-guard tasks 4.3 升硬改写）
 * 升硬前：非法 facet 拒绝 / 缺前缀警告放行 / `|` 与 `:` 文件名拒绝 三态；
 * 升硬后（design D3）：缺前缀一律拒绝，新增 kw > 5 与 topic 含非 ASCII 两项硬规则。
 * 本文件测 checkKeywordFacets 纯函数（签名：入参 parseFileName 产物、返回 string | null）；
 * 集成层（memory_update execute 不落盘验证）见 writer-taxonomy-integration.test.ts。
 */

import { describe, expect, it } from "vitest";
import { checkKeywordFacets } from "../lib/writer";

describe("checkKeywordFacets — 非法 facet 前缀拒绝", () => {
	it("非受控前缀 + `:`（foo:bar）→ 拒绝并列出受控五类", () => {
		const r = checkKeywordFacets({ topic: "topic", keywords: ["foo:bar"] });
		expect(r).toContain("foo");
		expect(r).toContain("tech / domain / entity / behavior / pitfall");
		expect(r).toContain("重试");
	});

	it("非受控前缀 + `-`（foo-bar）→ 拒绝并列出受控五类", () => {
		const r = checkKeywordFacets({ topic: "topic", keywords: ["foo-bar"] });
		expect(r).toContain("「foo」");
		expect(r).toContain("tech / domain / entity / behavior / pitfall");
	});

	it("受控 facet 前缀（大小写混合 Tech-DUCKDB）→ 放行", () => {
		const r = checkKeywordFacets({ topic: "topic", keywords: ["Tech-DUCKDB"] });
		expect(r).toBeNull();
	});
});

describe("checkKeywordFacets — 文件名非法字符（`|` 与 `:`）拒绝", () => {
	it("kw 含 `|`（tech-a|b 混形）→ 拒绝", () => {
		const r = checkKeywordFacets({ topic: "topic", keywords: ["tech-a|b"] });
		expect(r).toContain("|");
		expect(r).toContain("=");
	});

	it("受控前缀 + `:`（tech:duckdb frontmatter 形误入文件名）→ 拒绝", () => {
		const r = checkKeywordFacets({ topic: "topic", keywords: ["tech:duckdb"] });
		expect(r).toContain(":");
	});

	it("无前缀样式但含 `:`（1:2）→ 按字符非法拒绝", () => {
		const r = checkKeywordFacets({ topic: "topic", keywords: ["1:2"] });
		expect(r).toContain(":");
	});
});

describe("checkKeywordFacets — 缺前缀拒绝（memory-write-guard 升硬）", () => {
	it("全部无前缀 → 拒绝，消息点名缺前缀 kw 并附五类合法值与重试指引", () => {
		const r = checkKeywordFacets({ topic: "topic", keywords: ["git", "lint", "中文路径"] });
		expect(r).not.toBeNull();
		expect(r).toContain("git"); // 点名第一个缺前缀 kw
		expect(r).toContain("tech / domain / entity / behavior / pitfall"); // 五类合法值
		expect(r).toContain("重试"); // 修正指引
	});

	it("混合（部分受控前缀 + 部分 legacy）→ 拒绝且点名缺前缀的那个 kw", () => {
		const r = checkKeywordFacets({ topic: "topic", keywords: ["tech-duckdb", "git"] });
		expect(r).not.toBeNull();
		expect(r).toContain("「git」"); // 点名缺前缀者
		expect(r).not.toContain("「tech-duckdb」缺少"); // 不误伤受控词（点名片段不含受控词；全文含指引示例属合法）
	});

	it("空 keywords（无 kw 段）→ 放行", () => {
		const r = checkKeywordFacets({ topic: "topic", keywords: [] });
		expect(r).toBeNull();
	});

	it("同 facet 同义带前缀（domain-子代理=domain-sub）→ 剥前缀容错放行", () => {
		const r = checkKeywordFacets({ topic: "topic", keywords: ["domain-子代理=domain-sub"] });
		expect(r).toBeNull();
	});
});

describe("checkKeywordFacets — kw 条目数上限拒绝（升硬新增）", () => {
	it("6 条 → 拒绝，消息含上限 5", () => {
		const r = checkKeywordFacets({
			topic: "topic",
			keywords: ["tech-a", "tech-b", "tech-c", "tech-d", "tech-e", "tech-f"],
		});
		expect(r).not.toBeNull();
		expect(r).toContain("6");
		expect(r).toContain("5");
	});

	it("5 条（边界）→ 放行", () => {
		const r = checkKeywordFacets({
			topic: "topic",
			keywords: ["tech-a", "tech-b", "tech-c", "tech-d", "tech-e"],
		});
		expect(r).toBeNull();
	});
});

describe("checkKeywordFacets — topic 段非 ASCII 拒绝（升硬新增）", () => {
	it("topic 含中文 → 拒绝", () => {
		const r = checkKeywordFacets({ topic: "记忆路由", keywords: ["tech-duckdb"] });
		expect(r).not.toBeNull();
		expect(r).toContain("记忆路由");
		expect(r).toContain("非 ASCII");
	});

	it("ASCII 大写/下划线 topic（Memory_Routing-V2）→ 放行（口径：非 ASCII，非仅 [a-z0-9-]）", () => {
		const r = checkKeywordFacets({ topic: "Memory_Routing-V2", keywords: ["tech-duckdb"] });
		expect(r).toBeNull();
	});
});
