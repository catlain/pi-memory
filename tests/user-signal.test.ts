/**
 * 3.2 routing-register 单测：input → message_end[user] FIFO 配对（tasks §3.2）。
 * 入池断言经 SignalPool.prototype spy（registerRouting 闭包内 router 不外露）；mock 装配复用 routing-flows.test.ts 先例。
 * Scenario 对照（delta spec specs/memory-routing/spec.md）：
 * - ADDED「真人打字消息标 user 入池」「RPC 客户端消息按真人入池」→ interactive/rpc 配对后入池
 * - ADDED「slash 命令展开消息不入池」→ extension 不入池无报错
 * - ADDED「直塞消息无 input 记录不入池」→ 空队列 fail-open
 * - ADDED「steer 消息按到达序配对」→ FIFO 顺序配对、不比对文本
 * - ADDED「待消费队列超限丢最旧」→ 第 9 条 input 被丢、尾部 message_end 配对落空
 * - Design D5 → user 分支 return 不触发判定链（maybeTrigger 不被调）
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { topicMock, mapMock } = vi.hoisted(() => ({ topicMock: vi.fn(), mapMock: vi.fn() }));

vi.mock("@pi-atelier/shared-utils", () => ({
	getEffectiveConfig: () => ({ config: { enabled: true, batchChars: 50, includeSpecs: true, judgeModel: "" } }),
	patchSettingsSectionWithBackup: vi.fn(),
	SETTINGS_PATH: "/mock/global/settings.json",
}));
vi.mock("@pi-atelier/shared-utils/judge", () => ({
	createJudge: (opts: { label?: string }) => ({
		setContext: vi.fn(),
		judge: opts?.label === "memory-routing-topics" ? topicMock : mapMock,
	}),
}));
vi.mock("../lib/asset-catalog", () => ({
	collectMemoryAssets: () => [{ entry: "memory/git-trap--git.md", desc: "git 陷阱判例" }],
	collectSpecAssets: () => [{ entry: "openspec/specs/cap-a/spec.md", desc: "capA 规格" }],
}));

import { SignalPool } from "../lib/signal-pool";
import { MemoryRouter } from "../lib/routing";
import { registerRouting } from "../lib/routing-register";

function piStub() {
	const handlers: Record<string, Function[]> = {};
	return {
		on: (ev: string, fn: Function) => (handlers[ev] ??= []).push(fn),
		registerCommand: vi.fn(),
		events: { emit: vi.fn() },
		__handlers: handlers,
	} as any;
}

const userMsg = (text: string) => ({ message: { role: "user", content: text } });
const onInput = (pi: any) => pi.__handlers["input"][0];
const onMessageEnd = (pi: any) => pi.__handlers["message_end"][0];

let accumulateUserSpy: any;
let maybeTriggerSpy: any;

beforeEach(() => {
	accumulateUserSpy = vi.spyOn(SignalPool.prototype, "accumulateUser");
	maybeTriggerSpy = vi.spyOn(MemoryRouter.prototype, "maybeTrigger");
});
afterEach(() => {
	vi.restoreAllMocks();
});

describe("input → message_end[user] FIFO 配对（来源判别）", () => {
	it.each([
		["interactive", "真人打字消息标 user 入池"],
		["rpc", "RPC 客户端消息按真人入池"],
	])("来源 %s 的输入配对后放行入池（ADDED：%s）", async (source) => {
		const pi = piStub();
		registerRouting(pi);
		await onInput(pi)({ source, text: "继续" }, {});
		await onMessageEnd(pi)(userMsg("继续"), {});
		expect(accumulateUserSpy).toHaveBeenCalledTimes(1);
		expect(accumulateUserSpy.mock.calls[0][0]).toEqual(userMsg("继续"));
	});

	it("extension 注入不入池、无报错（ADDED：slash 命令展开消息不入池）", async () => {
		const pi = piStub();
		registerRouting(pi);
		await onInput(pi)({ source: "extension", text: "/memory-routing" }, {});
		await expect(onMessageEnd(pi)(userMsg("命令展开文本"), {})).resolves.toBeUndefined();
		expect(accumulateUserSpy).not.toHaveBeenCalled();
	});

	it("无 input 记录（空队列直塞）不入池、无报错（ADDED：直塞消息无 input 记录不入池）", async () => {
		const pi = piStub();
		registerRouting(pi);
		await expect(onMessageEnd(pi)(userMsg("直塞消息"), {})).resolves.toBeUndefined();
		expect(accumulateUserSpy).not.toHaveBeenCalled();
	});

	it("steer 交错到达序配对：FIFO 顺序、不比对文本（ADDED：steer 消息按到达序配对）", async () => {
		const pi = piStub();
		registerRouting(pi);
		await onInput(pi)({ source: "interactive", text: "第一条" }, {});
		await onInput(pi)({ source: "interactive", text: "第二条" }, {});
		await onMessageEnd(pi)(userMsg("被打断后的文本 X"), {}); // 配对队首第一条
		await onMessageEnd(pi)(userMsg("续聊文本 Y"), {}); // 配对第二条
		expect(accumulateUserSpy).toHaveBeenCalledTimes(2);
	});

	it("队列超限丢最旧：第 9 条 input 被丢、尾部 message_end 配对落空（ADDED：待消费队列超限丢最旧）", async () => {
		const pi = piStub();
		registerRouting(pi);
		for (let i = 0; i < 9; i++) await onInput(pi)({ source: "interactive", text: `msg${i}` }, {});
		for (let i = 0; i < 8; i++) await onMessageEnd(pi)(userMsg(`evt${i}`), {}); // 消费 msg1..msg8
		accumulateUserSpy.mockClear();
		await onMessageEnd(pi)(userMsg("evt8"), {}); // msg0 已丢：第 9 条落空
		expect(accumulateUserSpy).not.toHaveBeenCalled();
	});

	it("user 分支 return 不触发判定链（D5：maybeTrigger 不被调）", async () => {
		const pi = piStub();
		registerRouting(pi);
		await onInput(pi)({ source: "interactive", text: "继续" }, {});
		await onMessageEnd(pi)(userMsg("继续"), {});
		expect(maybeTriggerSpy).not.toHaveBeenCalled();
	});
});
