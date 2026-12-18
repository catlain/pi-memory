/**
 * 4.1 user-signal 整链级重写：旧信号池机制已拆（input/message_end[user] FIFO 配对、R1 模板命令原文选取、
 * R2 子代理上游短路均随 lib/signal-pool.ts 删除，旧场景随 delta spec「用户信号来源判别与标记」Requirement 移除；
 * 子代理 user 条目跳过由 entry-shaping.test.ts 承接）。本文件改测新 turn_end 触发链（routing-register.handleTurnEnd）：
 * ① gate 矩阵（enabled=false / sid 缺失 / 空链 / 未达阈值——路由开关直接驱动，不再走 config gate mock）
 * ② endOfTurn 双形态（event.toolResults 空/非空 → maybeTrigger opts）
 * ③ settle-continue 消费（pendingHintCount>0 → { continue: true }）
 * ④ readTracker 对账接线（start 记账 + result 对账，isError 不记已读）。
 * mock 装配复用 routing-flows.test.ts 先例（判定注入走 judge mock / 资产清单走 asset-catalog mock）。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { topicMock, mapMock, emitMock, settingsStore } = vi.hoisted(() => ({
	topicMock: vi.fn(),
	mapMock: vi.fn(),
	emitMock: vi.fn(),
	settingsStore: { enabled: true, batchChars: 50, includeSpecs: true, judgeModel: "" } as Record<string, unknown>,
}));

vi.mock("@pi-atelier/shared-utils", () => ({
	getEffectiveConfig: () => ({ config: { ...settingsStore } }),
	SETTINGS_PATH: "/mock/global/settings.json",
}));
vi.mock("@pi-atelier/shared-utils/judge", () => ({
	createJudge: (opts: { label?: string }) => ({ setContext: vi.fn(), judge: opts?.label === "memory-routing-topics" ? topicMock : mapMock }),
}));
vi.mock("../lib/asset-catalog", () => ({
	collectMemoryAssets: () => [{ entry: "memory/git-trap--git.md", desc: "git 陷阱判例" }],
	collectSpecAssets: () => [{ entry: "openspec/specs/cap-a/spec.md", desc: "capA 规格" }],
}));

import { MemoryRouter } from "../lib/routing";
import { registerRouting } from "../lib/routing-register";

function piStub() {
	const handlers: Record<string, Function[]> = {};
	return {
		on: (ev: string, fn: Function) => (handlers[ev] ??= []).push(fn),
		registerCommand: vi.fn(),
		sendMessage: vi.fn(), // settle-continue 补发空消息通道（consumePendingHint 调用，缺失即 fail-open 返回 false）
		events: { emit: emitMock },
		__handlers: handlers,
	} as any;
}

/** 触发链用例 ctx：sid / branch 可控（gate 矩阵需「sid 缺失」「空链」形态） */
function turnCtx(entries: unknown[] | null, sid?: string): unknown {
	return { sessionManager: sid ? { getSessionId: () => sid, getBranch: () => entries } : undefined };
}

/** 会话条目 fixture（SessionEntry.message 形态 + 游标切片所需 id/timestamp） */
function msgEntry(role: string, content: unknown, id: string, timestamp: string, extra?: Record<string, unknown>) {
	return { type: "message", message: { role, content, ...extra }, id, timestamp };
}

const longText = "x".repeat(60); // + [叙述] 前缀 ≥ batchChars 50 → 达阈值
const T0 = "2026-01-01T00:00:00.000Z";
let maybeTriggerSpy: any;

beforeEach(() => {
	vi.clearAllMocks();
	Object.assign(settingsStore, { enabled: true, batchChars: 50, includeSpecs: true, judgeModel: "" });
	topicMock.mockResolvedValue(["git"]);
	mapMock.mockResolvedValue([]);
	maybeTriggerSpy = vi.spyOn(MemoryRouter.prototype, "maybeTrigger");
});
afterEach(() => {
	vi.restoreAllMocks();
});

describe("turn_end 触发链 gate 矩阵（早退 = maybeTrigger 不被调）", () => {
	it("enabled=false 入口早退：不判定游标不动（design D5；恢复后判定批含关闭期间条目）", async () => {
		settingsStore.enabled = false;
		const pi = piStub();
		registerRouting(pi);
		const entries = [msgEntry("assistant", [{ type: "text", text: longText }], "e1", T0)];
		await pi.__handlers["turn_end"][0]({}, turnCtx(entries, "us-1"));
		expect(maybeTriggerSpy).not.toHaveBeenCalled(); // 关闭期不判定
		settingsStore.enabled = true; // 热读恢复（loadConfig 走 mock store）
		entries.push(msgEntry("assistant", [{ type: "text", text: "好的。" }], "e2", T0));
		await pi.__handlers["turn_end"][0]({}, turnCtx(entries, "us-1"));
		expect(mapMock).toHaveBeenCalledTimes(1); // 恢复后判定发生
		const text = String(topicMock.mock.calls[0][0].text);
		expect(text).toContain(`[叙述] ${longText}`); // 关闭期间条目仍在批中 ⇔ 关闭期游标未推进
	});

	it("sid 缺失（ctx 无 sessionManager）早退：不判定", async () => {
		const pi = piStub();
		registerRouting(pi);
		await pi.__handlers["turn_end"][0]({}, turnCtx([msgEntry("assistant", [{ type: "text", text: longText }], "e1", T0)]));
		expect(maybeTriggerSpy).not.toHaveBeenCalled();
	});

	it("空链（getBranch() 返回 []）早退：不判定", async () => {
		const pi = piStub();
		registerRouting(pi);
		await pi.__handlers["turn_end"][0]({}, turnCtx([], "us-3"));
		expect(maybeTriggerSpy).not.toHaveBeenCalled();
	});

	it("未达阈值早退：短叙述条目不判定（windowBatch gate）", async () => {
		const pi = piStub();
		registerRouting(pi);
		await pi.__handlers["turn_end"][0]({}, turnCtx([msgEntry("assistant", [{ type: "text", text: "好的。" }], "e1", T0)], "us-4"));
		expect(maybeTriggerSpy).not.toHaveBeenCalled();
	});
});

describe("endOfTurn 双形态（event.toolResults gate → maybeTrigger opts）", () => {
	it("event 无 toolResults（回合末）→ opts.endOfTurn=true", async () => {
		const pi = piStub();
		registerRouting(pi);
		await pi.__handlers["turn_end"][0]({}, turnCtx([msgEntry("assistant", [{ type: "text", text: longText }], "e1", T0)], "us-5"));
		expect(maybeTriggerSpy).toHaveBeenCalledTimes(1);
		expect(maybeTriggerSpy.mock.calls[0][2]).toEqual({ endOfTurn: true });
	});

	it("event.toolResults 非空（工具循环中间）→ opts.endOfTurn=false", async () => {
		const pi = piStub();
		registerRouting(pi);
		await pi.__handlers["turn_end"][0]({ toolResults: [{ isError: false }] }, turnCtx([msgEntry("assistant", [{ type: "text", text: longText }], "e1", T0)], "us-6"));
		expect(maybeTriggerSpy).toHaveBeenCalledTimes(1);
		expect(maybeTriggerSpy.mock.calls[0][2]).toEqual({ endOfTurn: false });
	});
});

describe("settle-continue 消费（agent_before_settle → consumePendingHint）", () => {
	it("判定命中后 pendingHintCount>0 → settle 返回 { continue: true }，消费尽后返回 {}", async () => {
		mapMock.mockResolvedValue(["git"]); // S2 命中关键词 git → 未读资产 memory/git-trap--git.md → emit hint
		const pi = piStub();
		registerRouting(pi);
		await pi.__handlers["turn_end"][0]({}, turnCtx([msgEntry("assistant", [{ type: "text", text: longText }], "e1", T0)], "us-7"));
		expect(emitMock).toHaveBeenCalled(); // 判定命中已 emit
		await expect(pi.__handlers["agent_before_settle"][0]({}, {})).resolves.toEqual({ continue: true }); // 有货：补发空消息 + continue
		await expect(pi.__handlers["agent_before_settle"][0]({}, {})).resolves.toEqual({}); // 消费尽：不再续期
	});

	it("无 pendingHint → settle 返回 {}（直通不干预）", async () => {
		const pi = piStub();
		registerRouting(pi);
		await expect(pi.__handlers["agent_before_settle"][0]({}, {})).resolves.toEqual({});
	});
});

describe("readTracker 对账接线（start 记账 + result 对账，isError 不记已读）", () => {
	it("read 成功对账记已读 → 判定命中已读资产无提醒", async () => {
		mapMock.mockResolvedValue(["git"]); // S2 关键词（须过 filterByVocabulary 词表白名单）命中 memory/git-trap--git.md
		const pi = piStub();
		registerRouting(pi);
		pi.__handlers["tool_execution_start"][0]({ toolName: "read", args: { path: "/w/memory/git-trap--git.md" }, toolCallId: "tc1" });
		await pi.__handlers["tool_result"][0]({ toolCallId: "tc1", isError: false, result: "ok" });
		await pi.__handlers["turn_end"][0]({}, turnCtx([msgEntry("assistant", [{ type: "text", text: longText }], "e1", T0)], "us-9"));
		expect(emitMock).not.toHaveBeenCalled(); // 命中但已读 → 无提醒
	});

	it("read 报错对账不记已读 → 同资产判定命中仍有提醒", async () => {
		mapMock.mockResolvedValue(["git"]);
		const pi = piStub();
		registerRouting(pi);
		pi.__handlers["tool_execution_start"][0]({ toolName: "read", args: { path: "/w/memory/git-trap--git.md" }, toolCallId: "tc1" });
		await pi.__handlers["tool_result"][0]({ toolCallId: "tc1", isError: true, result: "EACCES" });
		await pi.__handlers["turn_end"][0]({}, turnCtx([msgEntry("assistant", [{ type: "text", text: longText }], "e1", T0)], "us-10"));
		expect(emitMock).toHaveBeenCalled(); // isError 不记已读 → 命中未读资产 → 提醒
	});
});
