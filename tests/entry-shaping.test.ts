/**
 * 1.3 entry-shaping 单测：十一类型整形矩阵（tasks §1.3 / design D7 矩阵第 1、4 类）。
 * Scenario 对照（delta spec specs/memory-routing/spec.md「自言白语积累与批量触发」Requirement）：
 * - user 条目 → `[user]`（string 整条 / 数组逐 text 块 / image 跳过 / 空白零行 / LINE_CAP 截断）
 * - assistant 条目 → text `[叙述]` / thinking 丢 / toolCall `[tool]` 摘要
 * - toolResult 条目 → isError `[tool✗]` 头 200 字 / 成功丢
 * - custom_message 条目 → content 原文（string 整条 / 数组逐 text 块 / image 跳过 / 空零行）
 * - 其余九类条目丢弃
 * - 子代理锚（PI_SUBAGENT_RUN_ID / PI_SUBAGENT_CHILD_AGENT 任一存在）user 条目跳过、其余照常
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { HARD_CAP, LINE_CAP, isSubagentContext, shapeEntries, summarizeToolCall } from "../lib/entry-shaping";

/* ---- 条目工厂（防御解析只认 type / message.role / content 形态，非信号字段省略） ---- */
let seq = 0;
const base = () => ({ id: `e${++seq}`, parentId: null, timestamp: new Date().toISOString() });
const asEntry = (e: unknown) => e as unknown as SessionEntry;
const textBlock = (text: string) => ({ type: "text", text });
const userEntry = (content: unknown) => asEntry({ type: "message", ...base(), message: { role: "user", content } });
const assistantEntry = (...blocks: Array<Record<string, unknown>>) =>
	asEntry({ type: "message", ...base(), message: { role: "assistant", content: blocks } });
const toolResultEntry = (isError: boolean, content: unknown, toolName = "bash") =>
	asEntry({ type: "message", ...base(), message: { role: "toolResult", toolName, isError, content } });
const customMessageEntry = (content: unknown) => asEntry({ type: "custom_message", ...base(), customType: "note", content, display: true });
const bareEntry = (type: SessionEntry["type"]) => asEntry({ type, ...base() });

beforeEach(() => {
	// 与运行环境解耦：默认态确保非子代理（继承环境中残留锚也会被清掉）
	vi.unstubAllEnvs();
	delete process.env.PI_SUBAGENT_RUN_ID;
	delete process.env.PI_SUBAGENT_CHILD_AGENT;
});
afterEach(() => {
	vi.unstubAllEnvs();
});

describe("shapeEntries：user 条目整形", () => {
	it("string content 整条为 [user] 行", () => {
		expect(shapeEntries([userEntry("帮我看看 routing 的词表映射")])).toEqual(["[user] 帮我看看 routing 的词表映射"]);
	});

	it("数组形态逐 text 块成行、image 块跳过、空白块不入", () => {
		const lines = shapeEntries([userEntry([textBlock("帮我看看"), { type: "image", data: "raw" }, textBlock("   "), textBlock("routing 词表")])]);
		expect(lines).toEqual(["[user] 帮我看看", "[user] routing 词表"]);
	});

	it("长粘贴行截断至 LINE_CAP=2000（含前缀）", () => {
		expect(shapeEntries([userEntry("u".repeat(3000))])).toEqual([`[user] ${"u".repeat(LINE_CAP)}`]);
	});
});

describe("shapeEntries：assistant 条目整形", () => {
	it("text 块为 [叙述] 行；thinking 块丢弃", () => {
		const lines = shapeEntries([assistantEntry(textBlock("叙述一段"), { type: "thinking", thinking: "内心戏" })]);
		expect(lines).toEqual(["[叙述] 叙述一段"]);
	});

	it("toolCall 块为 [tool] 摘要行（名称+关键参数）", () => {
		const lines = shapeEntries([assistantEntry({ type: "toolCall", id: "t1", name: "bash", arguments: { command: "ls" } })]);
		expect(lines).toEqual(["[tool] bash: command=ls"]);
	});
});

describe("shapeEntries：toolResult 条目整形", () => {
	it("isError 为 [tool✗] 行、报错正文头 200 字", () => {
		const lines = shapeEntries([toolResultEntry(true, [textBlock("e".repeat(500))], "bash")]);
		expect(lines).toEqual([`[tool✗] bash → ${"e".repeat(200)}`]);
	});

	it("成功结果丢弃（体积大信号弱）", () => {
		expect(shapeEntries([toolResultEntry(false, [textBlock("正常输出")])])).toEqual([]);
	});
});

describe("shapeEntries：custom_message 条目整形", () => {
	it("string 整条原文（无前缀）", () => {
		expect(shapeEntries([customMessageEntry("提醒：测试跑完了")])).toEqual(["提醒：测试跑完了"]);
	});

	it("数组逐 text 块、image 跳过、全空白零行", () => {
		expect(shapeEntries([customMessageEntry([textBlock("第一段"), { type: "image", data: "raw" }, textBlock("  ")])])).toEqual(["第一段"]);
		expect(shapeEntries([customMessageEntry([textBlock("   ")])])).toEqual([]);
		expect(shapeEntries([customMessageEntry("")])).toEqual([]);
	});
});

describe("shapeEntries：其余九类条目丢弃", () => {
	it.each([
		["thinking_level_change"], ["model_change"], ["usage"], ["compaction"], ["branch_summary"],
		["custom"], ["context_edit"], ["label"], ["session_info"],
	] as Array<[SessionEntry["type"]]>)("%s 条目零行", (type) => {
		expect(shapeEntries([bareEntry(type)])).toEqual([]);
	});
});

describe("shapeEntries：子代理锚排除（design Goals「子代理会话保持」）", () => {
	it.each([["PI_SUBAGENT_RUN_ID"], ["PI_SUBAGENT_CHILD_AGENT"]])("锚 %s 存在时 user 条目跳过", (anchor) => {
		vi.stubEnv(anchor, "child-run-1");
		expect(isSubagentContext()).toBe(true);
		expect(shapeEntries([userEntry("任务书里的用户输入")])).toEqual([]);
	});

	it("锚存在时 assistant / toolResult / custom_message 条目照常整形", () => {
		vi.stubEnv("PI_SUBAGENT_RUN_ID", "child-run-1");
		const lines = shapeEntries([
			assistantEntry(textBlock("子代理叙述")),
			toolResultEntry(true, [textBlock("子代理报错")], "bash"),
			customMessageEntry("子代理提醒"),
		]);
		expect(lines).toEqual(["[叙述] 子代理叙述", "[tool✗] bash → 子代理报错", "子代理提醒"]);
	});

	it("锚不存在时 user 条目照常整形", () => {
		expect(isSubagentContext()).toBe(false);
		expect(shapeEntries([userEntry("普通会话输入")])).toEqual(["[user] 普通会话输入"]);
	});
});

describe("shapeEntries：混合批次与容错", () => {
	it("多类型条目按序拼接信号行", () => {
		const lines = shapeEntries([
			userEntry("先把测试跑绿"),
			assistantEntry(textBlock("收到，开跑"), { type: "toolCall", id: "t1", name: "bash", arguments: { command: "vitest run" } }),
			toolResultEntry(true, [textBlock("boom")], "bash"),
			customMessageEntry("构建提醒"),
			bareEntry("usage"),
		]);
		expect(lines).toEqual([
			"[user] 先把测试跑绿",
			"[叙述] 收到，开跑",
			"[tool] bash: command=vitest run",
			"[tool✗] bash → boom",
			"构建提醒",
		]);
	});

	it("空批次零行；非数组实参不炸（防御解析静默）", () => {
		expect(shapeEntries([])).toEqual([]);
	});
});

describe("迁入口径（自 signal-pool 复制，非共享引用）", () => {
	it("LINE_CAP=2000 / HARD_CAP=6000", () => {
		expect(LINE_CAP).toBe(2000);
		expect(HARD_CAP).toBe(6000);
	});

	it.each([
		["命令参数优先", "bash", { command: "ls -la", path: "/tmp" }, "bash: command=ls -la"],
		["无关键参数回退 JSON 截 200", "read", { other: 1 }, "read: {\"other\":1}"],
	] as Array<[string, string, Record<string, unknown>, string]>)("summarizeToolCall：%s", (_label, name, args, want) => {
		expect(summarizeToolCall(name, args)).toBe(want);
	});
});
