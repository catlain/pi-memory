/**
 * routing 接线组（turn_end 触发链 / 游标语义 / readTracker 对账；直驱组见 routing-flows.test.ts）：
 * registerRouting 事件接线——未达阈值不判定游标不动、跨回合累计（design D1）、
 * 判定后游标推进、报错工具行整形、已读对账。持久化走真实 routing-state 落
 * tests/setup/global-isolation.ts 的 STATE_DIR 沙箱（每用例唯一 sid 防文件内状态残留）。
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
	SETTINGS_PATH: "/mock/global/settings.json",
}));

vi.mock("@pi-atelier/shared-utils/judge", () => ({
	// 两段判定：工厂按 label 分流（S1 提取领域名 / S2 词表映射）
	createJudge: (opts: { label?: string }) => ({ setContext: vi.fn(), judge: opts?.label === "memory-routing-topics" ? topicMock : mapMock }),
}));
vi.mock("../lib/asset-catalog", () => ({
	collectMemoryAssets: () => [{ entry: "memory/git-trap--git.md", desc: "git 陷阱判例" }],
	collectSpecAssets: () => [{ entry: "openspec/specs/cap-a/spec.md", desc: "capA 规格" }],
}));

import { registerRouting } from "../lib/routing-register";

function piStub() {
	const handlers: Record<string, Function[]> = {};
	return {
		on: (ev: string, fn: Function) => (handlers[ev] ??= []).push(fn),
		registerCommand: vi.fn(),
		events: { emit: emitMock },
		__handlers: handlers,
	} as any;
}

const longText = "x".repeat(60);

// 每用例唯一 sid：真实 loadRoutingState/persistState 落沙箱 STATE_DIR，唯一 sid 防同文件内状态残留
let sidSeq = 0;

/** turn_end 接线用例 ctx：sessionManager.getBranch() 供游标段整形（branchOf 窄化口径）；数组引用可变，push 即追加条目 */
function turnCtx(entries: unknown[]): unknown {
	const sid = `flows-w-${++sidSeq}`;
	return { sessionManager: { getSessionId: () => sid, getBranch: () => entries } };
}

/** 会话条目 fixture（SessionEntry.message 形态 + 游标切片所需 id/timestamp，D3） */
function msgEntry(role: string, content: unknown, id: string, timestamp: string, extra?: Record<string, unknown>) {
	return { type: "message", message: { role, content, ...extra }, id, timestamp };
}

const T0 = "2026-01-01T00:00:00.000Z";

beforeEach(() => {
	vi.clearAllMocks();
	Object.assign(settingsStore, { enabled: true, batchChars: 50, includeSpecs: true, judgeModel: "" });
	topicMock.mockResolvedValue(["git"]);
	mapMock.mockResolvedValue([]);
});

describe("registerRouting 事件接线", () => {
	it("短叙述条目不足阈值不判定（windowBatch gate）", async () => {
		const pi = piStub();
		registerRouting(pi);
		const ctx = turnCtx([msgEntry("assistant", [{ type: "text", text: "好的。" }], "e1", T0)]);
		await pi.__handlers["turn_end"][0]({}, ctx);
		expect(mapMock).not.toHaveBeenCalled();
	});

	it("跨回合累计：未达阈值不判定游标不动，累计达阈值回合计入此前各行", async () => {
		// design D1：windowBatch null → setCursor 之前 return（routing-register L68-69 先于 L76）——
		// 未达阈值不判定、游标不动、未判段跨回合累计；含前两回合行 ⇔ 前两回合游标从未推进（忠实等价观测面）
		const pi = piStub();
		registerRouting(pi);
		const entries: unknown[] = [];
		const ctx = turnCtx(entries);
		entries.push(msgEntry("assistant", [{ type: "text", text: "好的。" }], "e1", T0));
		await pi.__handlers["turn_end"][0]({}, ctx);
		expect(mapMock).not.toHaveBeenCalled(); // 回合1：不足阈值不判定
		entries.push(msgEntry("assistant", [{ type: "text", text: "继续。" }], "e2", T0));
		await pi.__handlers["turn_end"][0]({}, ctx);
		expect(mapMock).not.toHaveBeenCalled(); // 回合2：仍不足，游标保持原值
		entries.push(msgEntry("assistant", [{ type: "text", text: longText }], "e3", T0));
		await pi.__handlers["turn_end"][0]({}, ctx);
		expect(mapMock).toHaveBeenCalledTimes(1); // 回合3：累计达阈值 → 判定发生
		const text = String(topicMock.mock.calls[0][0].text);
		expect(text).toContain("[叙述] 好的。"); // 批含回合1行（游标若已越过 e1 则不会出现）
		expect(text).toContain("[叙述] 继续。"); // 批含回合2行
		expect(text).toContain(`[叙述] ${longText}`); // 触发回合自身行
	});

	it("turn_end 接入后游标段满阈值判定发生", async () => {
		const pi = piStub();
		registerRouting(pi);
		const ctx = turnCtx([msgEntry("assistant", [{ type: "text", text: longText }], "e1", T0)]);
		await pi.__handlers["turn_end"][0]({}, ctx);
		expect(mapMock).toHaveBeenCalledTimes(1);
	});

	it("报错 toolResult 条目整形入批驱动判定（[tool✗] 行）", async () => {
		const pi = piStub();
		registerRouting(pi);
		const ctx = turnCtx([
			msgEntry(
				"toolResult",
				[{ type: "text", text: `ETARGET No matching version ${"y".repeat(60)}` }],
				"e0",
				T0,
				{ isError: true, toolName: "bash" },
			),
		]);
		await pi.__handlers["turn_end"][0]({}, ctx);
		expect(mapMock).toHaveBeenCalledTimes(1);
		expect(String(topicMock.mock.calls[0][0].text)).toContain("[tool✗] bash → ETARGET");
	});

	it("read 成功经 tool_result 记入已读集合（判定命中已读资产无提醒）", async () => {
		mapMock.mockResolvedValue(["git 陷阱"]);
		const pi = piStub();
		registerRouting(pi);
		pi.__handlers["tool_execution_start"][0]({ toolName: "read", args: { path: "/w/memory/git-trap--git.md" }, toolCallId: "tc1" });
		pi.__handlers["tool_result"][0]({ toolCallId: "tc1", isError: false, result: "ok" });
		const ctx = turnCtx([msgEntry("assistant", [{ type: "text", text: longText }], "e1", T0)]);
		await pi.__handlers["turn_end"][0]({}, ctx);
		expect(emitMock).not.toHaveBeenCalled();
	});

	it("判定后游标推进：新追加短条目单独成段不足阈值不重判（区别于 judgedBatches 幂等）", async () => {
		// 游标推进忠实观测：判定后游标越过 e1；追加新条目 e2 再触发 → seg=[e2] 不足阈值 → 不判定。
		// 若游标未推进，seg=[e1,e2] 超阈值且批文本 ≠ 首批 → 幂等不拦 → mapMock 会到 2 次；保持 1 次 ⇔ 游标已推进
		const pi = piStub();
		registerRouting(pi);
		const entries = [msgEntry("assistant", [{ type: "text", text: longText }], "e1", T0)];
		const ctx = turnCtx(entries);
		await pi.__handlers["turn_end"][0]({}, ctx);
		expect(mapMock).toHaveBeenCalledTimes(1); // 首段满阈值判定
		entries.push(msgEntry("assistant", [{ type: "text", text: "好的。" }], "e2", T0));
		await pi.__handlers["turn_end"][0]({}, ctx);
		expect(mapMock).toHaveBeenCalledTimes(1); // 新段不足阈值：不判定（游标已消费 e1）
	});

	it("UserMessage content 为 string 形态不炸：经 turn_end 整形判定不炸", async () => {
		// 1.4.3 回归：content 字符串形态曾致 blocks.some is not a function；
		// D7 矩阵下 string 整条整形为 [user] 行入批（原「string 不入池无判定」断言随池机制拆除，见收尾 open_questions）
		const pi = piStub();
		registerRouting(pi);
		const ctx = turnCtx([msgEntry("user", "纯字符串叙述长文本文本".repeat(60), "e1", T0)]);
		await expect(pi.__handlers["turn_end"][0]({}, ctx)).resolves.toBeUndefined();
		expect(mapMock).toHaveBeenCalledTimes(1);
	});
});
