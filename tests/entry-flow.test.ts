/**
 * 4.1 / 4.3 整链级条目形态用例（design D7 用例 4 / 7；tasks §4.1 / §4.3 收口补全）：
 * 经 registerRouting 的 turn_end handler 驱动（桩与驱动形态参照 routing-flows-wiring.test.ts：
 * 每用例唯一 sid、真实持久化落 global-isolation 的 STATE_DIR 沙箱；判定走 judge mock，
 * 以 S1（topics judge）输入文本为「判定输入」观测面）。
 * 四组：① user 条目入批（text 块数组 / string）② custom_message 直塞形态（triggerTurn:false
 * 落条目：content 计字符参与阈值、判定输入含原文无前缀）③ custom_message 提醒形态
 * （content "" 整形零行：单独不触发判定、并存不产生行）④ 子代理会话（桥接锚）user 不入批、
 * assistant 与 isError toolResult 照常入批。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
	createJudge: (opts: { label?: string }) => ({
		setContext: vi.fn(),
		judge: opts?.label === "memory-routing-topics" ? topicMock : mapMock,
	}),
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
const textBlock = (text: string) => ({ type: "text", text });
const T0 = "2026-01-01T00:00:00.000Z";

// 每用例唯一 sid：真实 loadRoutingState/persistState 落沙箱 STATE_DIR，唯一 sid 防同文件内状态残留
let sidSeq = 0;

/** turn_end 用例 ctx：sessionManager.getBranch() 供游标段整形；数组引用可变，push 即追加条目 */
function turnCtx(entries: unknown[]): unknown {
	const sid = `entry-flow-${++sidSeq}`;
	return { sessionManager: { getSessionId: () => sid, getBranch: () => entries } };
}

/** message 型条目 fixture（SessionEntry.message 形态 + 游标切片所需 id/timestamp） */
function msgEntry(role: string, content: unknown, id: string, timestamp: string, extra?: Record<string, unknown>) {
	return { type: "message", message: { role, content, ...extra }, id, timestamp };
}

/** custom_message 条目 fixture（SDK SessionEntry.custom_message 形态；triggerTurn:false 直塞与扩展提醒持久化后均落此型） */
function customMessageEntry(content: unknown, customType = "feishu_message", display = false) {
	return { type: "custom_message", id: `cm-${++sidSeq}`, parentId: null, timestamp: T0, customType, content, display };
}

beforeEach(() => {
	vi.clearAllMocks();
	Object.assign(settingsStore, { enabled: true, batchChars: 50, includeSpecs: true, judgeModel: "" });
	topicMock.mockResolvedValue(["git"]);
	mapMock.mockResolvedValue([]);
});
afterEach(() => {
	vi.unstubAllEnvs();
});

describe("整链级条目形态用例（turn_end → 判定批）", () => {
	describe("user 条目入批", () => {
		it.each([
			[
				"content 为 text 块数组：逐块成行",
				[textBlock(`需求梳理${"a".repeat(30)}`), textBlock(`补充约束${"b".repeat(30)}`)],
				[`[user] 需求梳理${"a".repeat(30)}`, `[user] 补充约束${"b".repeat(30)}`],
			],
			["content 为 string：整条成行", `把 ${"s".repeat(48)} 收尾`, [`[user] 把 ${"s".repeat(48)} 收尾`]],
		] as Array<[string, unknown, string[]]>)("%s → 判定输入含对应 [user] 行", async (_label, content, want) => {
			const pi = piStub();
			registerRouting(pi);
			const ctx = turnCtx([msgEntry("user", content, "e1", T0)]);
			await pi.__handlers["turn_end"][0]({}, ctx);
			expect(mapMock).toHaveBeenCalledTimes(1); // 达阈值触发判定（条目计入字符）
			const text = String(topicMock.mock.calls[0][0].text);
			for (const line of want) expect(text).toContain(line);
		});
	});

	describe("custom_message 条目入批——直塞形态（triggerTurn:false）", () => {
		it("content 计字符参与阈值、判定输入含原文（无前缀）", async () => {
			const pi = piStub();
			registerRouting(pi);
			const body = `飞书同步：${"f".repeat(50)}`; // 55 字符，单条目即越 batchChars=50
			const ctx = turnCtx([customMessageEntry(body)]);
			await pi.__handlers["turn_end"][0]({}, ctx);
			expect(mapMock).toHaveBeenCalledTimes(1); // 无其他条目仍触发 ⇔ content 计入字符阈值
			const text = String(topicMock.mock.calls[0][0].text);
			expect(text).toBe(body); // 判定输入恰为原文行：无 [user]/[叙述] 等前缀、无其他行
		});
	});

	describe("custom_message 条目入批——提醒形态（content 空串整形零行）", () => {
		it("单独存在不触发判定（零行不足阈值零 LLM 调用）", async () => {
			const pi = piStub();
			registerRouting(pi);
			const ctx = turnCtx([customMessageEntry("")]);
			await pi.__handlers["turn_end"][0]({}, ctx);
			expect(topicMock).not.toHaveBeenCalled();
			expect(mapMock).not.toHaveBeenCalled();
		});

		it("与 assistant 条目并存达阈值：判定输入不含任何来自它的行", async () => {
			const pi = piStub();
			registerRouting(pi);
			const ctx = turnCtx([customMessageEntry(""), msgEntry("assistant", [textBlock(longText)], "e2", T0)]);
			await pi.__handlers["turn_end"][0]({}, ctx);
			expect(mapMock).toHaveBeenCalledTimes(1);
			const text = String(topicMock.mock.calls[0][0].text);
			expect(text).toBe(`[叙述] ${longText}`); // 恰一行：空提醒零行、无空行混入
		});
	});

	describe("子代理会话（桥接锚）经 turn_end", () => {
		it.each([
			["PI_SUBAGENT_RUN_ID"],
			["PI_SUBAGENT_CHILD_AGENT"],
		] as Array<[string]>)("锚 %s 存在：user 条目不入批，assistant 与 isError toolResult 照常入批", async (anchor) => {
			vi.stubEnv(anchor, "child-run-1");
			const pi = piStub();
			registerRouting(pi);
			const entries = [
				msgEntry("user", `子代理任务书${"t".repeat(50)}`, "e1", T0), // 单独足达阈值：若误入批将污染判定输入
				msgEntry("assistant", [textBlock(longText)], "e2", T0),
				msgEntry("toolResult", [textBlock(`ERR boom ${"z".repeat(50)}`)], "e3", T0, { isError: true, toolName: "bash" }),
			];
			const ctx = turnCtx(entries);
			await pi.__handlers["turn_end"][0]({}, ctx);
			expect(mapMock).toHaveBeenCalledTimes(1);
			const text = String(topicMock.mock.calls[0][0].text);
			expect(text).not.toContain("[user]"); // user 条目（任务书）不入批
			expect(text).toContain(`[叙述] ${longText}`); // assistant 条目照常入批
			expect(text).toContain("[tool✗] bash → ERR boom"); // isError toolResult 条目照常入批
		});
	});
});
