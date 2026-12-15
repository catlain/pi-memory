/**
 * 3.1 signal-pool 单测：accumulateUser 的 [user] 行入池形态（tasks §3.1）。
 * Scenario 对照（delta spec specs/memory-routing/spec.md）：
 * - ADDED「真人打字消息标 user 入池」「RPC 客户端消息按真人入池」→ 两形态 [user] 行
 *   （池层与 source 无关，interactive/rpc 判别在 register 层，见 user-signal.test.ts）
 * - RENAMED「自言白语积累与批量触发【v3.5】」之「长粘贴消息行截断」→ 超长行截 LINE_CAP（2000）前缀
 * - ADDED「短消息不筛全量入池」→ 两字符消息完整入池
 * - RENAMED「自言白语积累与批量触发【v3.5】」之「用户消息混合入池」→ 四源同池字符统一累计
 * - MODIFIED「批量判定输入与输出契约」之「判定输入含用户信号行」→ takeBatch 工作批含 [user] 行
 */
import { describe, expect, it } from "vitest";
import { SignalPool } from "../lib/signal-pool";

/** message_end 事件两形态（msg-shapes.userTextsOf 的输入面） */
const userString = (text: string) => ({ message: { role: "user", content: text } });
const textBlock = (text: string) => ({ type: "text", text });
const userBlocks = (...blocks: Array<Record<string, unknown>>) => ({ message: { role: "user", content: blocks } });
const assistantText = (text: string) => ({ message: { role: "assistant", content: [textBlock(text)] } });
const assistantToolCall = (name: string, args: Record<string, unknown>) => ({
	message: { role: "assistant", content: [{ type: "toolCall", name, arguments: args }] },
});

describe("SignalPool#accumulateUser：[user] 行入池形态", () => {
	it.each([
		["string content 整条一行", userString("帮我看看 routing 的词表映射")],
		["数组形态逐 text 块成行", userBlocks(textBlock("帮我看看"), textBlock("routing 的词表映射"))],
	])("真人消息（%s）入池为 [user] 标记行", (_label, event) => {
		const pool = new SignalPool();
		pool.accumulateUser(event);
		expect(pool.size).toBeGreaterThan(0);
		const batch = pool.takeBatch(1)!;
		expect(batch).not.toBeNull();
		expect(batch!.lines.length).toBeGreaterThan(0);
		for (const line of batch!.lines) expect(line.startsWith("[user] ")).toBe(true);
	});

	it("长粘贴消息行截断至 LINE_CAP=2000（含 [user] 前缀）", () => {
		const pool = new SignalPool();
		pool.accumulateUser(userString("u".repeat(3000)));
		const batch = pool.takeBatch(1)!;
		expect(batch!.lines).toEqual([`[user] ${"u".repeat(2000)}`]);
	});

	it("短消息（两字符）不筛全量入池、未达上限无截断", () => {
		const pool = new SignalPool();
		pool.accumulateUser(userString("继续"));
		const batch = pool.takeBatch(1)!;
		expect(batch!.lines).toEqual(["[user] 继续"]);
	});

	it("image 块跳过、空白 text 块不入池", () => {
		const pool = new SignalPool();
		pool.accumulateUser(userBlocks({ type: "image", data: "raw-bytes" }, textBlock("   "), textBlock("有货")));
		const batch = pool.takeBatch(1)!;
		expect(batch!.lines).toEqual(["[user] 有货"]);
	});

	it("判定输入工作批含 [user] 行（MODIFIED：判定输入含用户信号行）", () => {
		const pool = new SignalPool();
		pool.accumulate(assistantText("叙述一段"));
		pool.accumulateUser(userString("继续"));
		const batch = pool.takeBatch(1)!;
		expect(batch!.lines).toContain("[user] 继续");
	});
});

describe("SignalPool：四信号源混合字符累计", () => {
	it("叙述 + 工具摘要 + 报错 + [user] 同池逐行积累，字符统一累加", () => {
		const pool = new SignalPool();
		pool.accumulate(assistantText("这是叙述")); // 叙述源
		pool.accumulate(assistantToolCall("bash", { command: "ls" })); // 工具摘要源
		pool.observeToolResult("bash", {}, true, "boom"); // 报错源
		pool.accumulateUser(userString("继续")); // 用户消息源
		const batch = pool.takeBatch(1)!;
		expect(batch!.lines.some((l) => l.startsWith("[叙述] "))).toBe(true);
		expect(batch!.lines.some((l) => l.startsWith("[tool] "))).toBe(true);
		expect(batch!.lines.some((l) => l.startsWith("[tool✗] "))).toBe(true);
		expect(batch!.lines).toContain("[user] 继续");
		// 字符计量 = 行长求和（含 [user] 行），非消息数
		expect(batch!.chars).toBe(batch!.lines.reduce((n, l) => n + l.length, 0));
	});

	it("user 消息经 accumulate 分流转发（message_end user 分流不动触发链）", () => {
		const pool = new SignalPool();
		pool.accumulate(userString("经 accumulate 进来的 user 消息"));
		const batch = pool.takeBatch(1)!;
		expect(batch!.lines).toEqual(["[user] 经 accumulate 进来的 user 消息"]);
	});
});
