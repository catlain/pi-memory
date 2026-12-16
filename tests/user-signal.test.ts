/**
 * 3.2 routing-register 单测：input → message_end[user] FIFO 配对（tasks §3.2）。
 * 入池断言经 SignalPool.prototype spy（registerRouting 闭包内 router 不外露）；mock 装配复用 routing-flows.test.ts 先例。
 * Scenario 对照（delta spec specs/memory-routing/spec.md）：
 * - ADDED「真人打字消息标 user 入池」「RPC 客户端消息按真人入池」→ interactive/rpc 配对后入池
 * - ADDED「扩展注册命令展开消息不入池」→ extension 不入池无报错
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
	// 锚环境固定（批 3 环境事实）：本进程为 spawn 派发的子代理，自带 PI_SUBAGENT_RUN_ID / PI_SUBAGENT_CHILD_AGENT，
	// 继承进 vitest 会触发 R2 上游短路使既有 input 配对用例假红。走 input→message_end 配对路径的用例
	// 统一在 beforeEach 固定两锚为未设置（vitest 3.2.6 实测：vi.stubEnv(name, undefined) → delete process.env[name]，真 unset 语义）。
	vi.stubEnv("PI_SUBAGENT_RUN_ID", undefined);
	vi.stubEnv("PI_SUBAGENT_CHILD_AGENT", undefined);
	accumulateUserSpy = vi.spyOn(SignalPool.prototype, "accumulateUser");
	maybeTriggerSpy = vi.spyOn(MemoryRouter.prototype, "maybeTrigger");
});
afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs(); // 恢复进程原始值（带锚无害：下一用例 beforeEach 重新固定为未设置）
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

	it("extension 注入不入池、无报错（ADDED：扩展注册命令展开消息不入池）", async () => {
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

describe("R1 用户信号入池语义：模板命令原文 vs 展开正文（tasks §3.1）", () => {
	it("input 记录以 / 开头且正文为展开全文 → 入池取记录原文、正文不入池（ADDED：模板命令原文入池、展开正文不入池）", async () => {
		const pi = piStub();
		registerRouting(pi);
		const body = `以下是 /opsx-verify 指令展开后的完整验证清单模板${"正文".repeat(20)}`;
		await onInput(pi)({ source: "interactive", text: "/opsx-verify X" }, {});
		await onMessageEnd(pi)(userMsg(body), {});
		// 原文与展开正文不一致且原文以 / 开头 → 合成事件（content=记录原文）入池；仅 1 次调用即正文未入池
		expect(accumulateUserSpy).toHaveBeenCalledTimes(1);
		expect(accumulateUserSpy.mock.calls[0][0]).toEqual({ message: { role: "user", content: "/opsx-verify X" } });
	});

	it("普通消息（记录=正文）→ 入池正文（R1 回归锁定：一致时入正文）", async () => {
		const pi = piStub();
		registerRouting(pi);
		await onInput(pi)({ source: "interactive", text: "继续" }, {});
		await onMessageEnd(pi)(userMsg("继续"), {});
		expect(accumulateUserSpy).toHaveBeenCalledTimes(1);
		expect(accumulateUserSpy.mock.calls[0][0]).toEqual(userMsg("继续"));
	});

	it("记录不以 / 开头且 ≠ 正文 → 入池正文（锁定 R1 原文选取只作用于 / 开头记录）", async () => {
		const pi = piStub();
		registerRouting(pi);
		await onInput(pi)({ source: "interactive", text: "多段消息" }, {});
		await onMessageEnd(pi)(userMsg("展开成不同正文"), {});
		expect(accumulateUserSpy).toHaveBeenCalledTimes(1);
		expect(accumulateUserSpy.mock.calls[0][0]).toEqual(userMsg("展开成不同正文"));
	});

	it("含图消息（记录=text 块）→ 入池正文（R1 回归锁定：image 块跳过不破坏一致判定）", async () => {
		const pi = piStub();
		registerRouting(pi);
		const evt = { message: { role: "user", content: [{ type: "text", text: "看这张图" }, { type: "image", data: "raw-bytes" }] } };
		await onInput(pi)({ source: "interactive", text: "看这张图" }, {});
		await onMessageEnd(pi)(evt, {});
		// userTextsOf 提取恰一个 text 块且全等 → 一致 → 入正文（原事件整体，池层跳过 image 块）
		expect(accumulateUserSpy).toHaveBeenCalledTimes(1);
		expect(accumulateUserSpy.mock.calls[0][0]).toEqual(evt);
	});

	it("多 text 块正文 + 记录以 / 开头 → 入池取记录原文（D1 比较基准：多 text 块视为不一致）", async () => {
		const pi = piStub();
		registerRouting(pi);
		const evt = { message: { role: "user", content: [{ type: "text", text: "第一段" }, { type: "text", text: "第二段" }] } };
		await onInput(pi)({ source: "interactive", text: "/opsx-plan Y" }, {});
		await onMessageEnd(pi)(evt, {});
		expect(accumulateUserSpy).toHaveBeenCalledTimes(1);
		expect(accumulateUserSpy.mock.calls[0][0]).toEqual({ message: { role: "user", content: "/opsx-plan Y" } });
	});

	it("skill 命令 /skill:<name> X 展开为 <skill …> 块 → 入池 /skill:<name> X（ADDED：模板命令原文入池同路径）", async () => {
		const pi = piStub();
		registerRouting(pi);
		const skillBody = '<skill name="pi-writer">以下是展开后的完整创作提示词模板正文</skill>';
		await onInput(pi)({ source: "interactive", text: "/skill:pi-writer 写一篇文章" }, {});
		await onMessageEnd(pi)(userMsg(skillBody), {});
		expect(accumulateUserSpy).toHaveBeenCalledTimes(1);
		expect(accumulateUserSpy.mock.calls[0][0]).toEqual({ message: { role: "user", content: "/skill:pi-writer 写一篇文章" } });
	});

	it("多 text 块正文 + 记录不以 / 开头 → 入池正文（D1 比较基准补全：四分支闭合）", async () => {
		const pi = piStub();
		registerRouting(pi);
		const evt = { message: { role: "user", content: [{ type: "text", text: "第一段" }, { type: "text", text: "第二段" }] } };
		await onInput(pi)({ source: "interactive", text: "多段消息" }, {});
		await onMessageEnd(pi)(evt, {});
		expect(accumulateUserSpy).toHaveBeenCalledTimes(1);
		expect(accumulateUserSpy.mock.calls[0][0]).toEqual(evt);
	});
});

describe("R2 子代理会话上游短路（tasks §3.2）", () => {
	it("桥接锚真值 → input 短路不记录：配对落空不入池、无报错（ADDED：子代理会话上游短路）", async () => {
		vi.stubEnv("PI_SUBAGENT_RUN_ID", "run-123");
		const pi = piStub();
		registerRouting(pi);
		await onInput(pi)({ source: "interactive", text: "任务书消息" }, {});
		// 短路后 pendingUserInputs 为空 → 配对落空归未知态（不入池），handler 链 fail-open 无报错
		await expect(onMessageEnd(pi)(userMsg("任务书消息"), {})).resolves.toBeUndefined();
		expect(accumulateUserSpy).not.toHaveBeenCalled();
	});

	it("vi.unstubAllEnvs() 后同形态输入 → 普通会话行为与现状一致：照常配对入池（R2 回归锁定）", async () => {
		vi.stubEnv("PI_SUBAGENT_RUN_ID", "run-123");
		const piA = piStub();
		registerRouting(piA);
		await onInput(piA)({ source: "interactive", text: "继续" }, {});
		await onMessageEnd(piA)(userMsg("继续"), {});
		expect(accumulateUserSpy).not.toHaveBeenCalled(); // 短路生效
		// vitest 3.2.6 实测（vi.bdSIJ99Y.js L3969）：unstubAllEnvs 恢复「首次 stub 前」的进程原始值
		// （本进程原始值带锚），故恢复普通会话态须重新固定锚为未设置
		vi.unstubAllEnvs();
		vi.stubEnv("PI_SUBAGENT_RUN_ID", undefined);
		vi.stubEnv("PI_SUBAGENT_CHILD_AGENT", undefined);
		const piB = piStub();
		registerRouting(piB);
		await onInput(piB)({ source: "interactive", text: "继续" }, {});
		await onMessageEnd(piB)(userMsg("继续"), {});
		expect(accumulateUserSpy).toHaveBeenCalledTimes(1);
		expect(accumulateUserSpy.mock.calls[0][0]).toEqual(userMsg("继续"));
	});

	it("stubEnv 锚真值下 assistant 三源照常入池：短路只锁 input 不伤触发链（ADDED）", async () => {
		vi.stubEnv("PI_SUBAGENT_RUN_ID", "run-123");
		vi.stubEnv("PI_SUBAGENT_CHILD_AGENT", "child-456");
		const pi = piStub();
		registerRouting(pi);
		const accumulateSpy = vi.spyOn(SignalPool.prototype, "accumulate");
		const observeSpy = vi.spyOn(SignalPool.prototype, "observeToolResult");
		// 叙述源：message_end[assistant] 短文本入池（三源合计 < batchChars 50，不触发判定不干扰断言）
		await onMessageEnd(pi)({ message: { role: "assistant", content: [{ type: "text", text: "好的，已处理。" }] } }, {});
		// 工具摘要源：message_end[assistant] 纯 toolCall 消息入池
		await onMessageEnd(pi)({ message: { role: "assistant", content: [{ type: "toolCall", name: "bash", arguments: { command: "npm view x" } }] } }, {});
		// 报错源：tool_execution_start + tool_result(isError=true) 入池
		pi.__handlers["tool_execution_start"][0]({ toolName: "bash", args: { command: "npm view x" }, toolCallId: "tc1" });
		await pi.__handlers["tool_result"][0]({ toolCallId: "tc1", isError: true, result: "ETARGET ..." });
		expect(accumulateSpy).toHaveBeenCalledTimes(2); // 叙述 + 工具摘要
		expect(observeSpy).toHaveBeenCalledTimes(1); // 报错
	});
});
