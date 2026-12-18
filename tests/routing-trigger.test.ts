/**
 * routing 触发链整链测试（tasks §3.7 / design D7 用例 3/5/6/8/9；超窗 D4 用例拆 tests/routing-window.test.ts）：
 * 激发分流（有工具结果 emit 不置计数 / 无工具结果置计数走 settle-continue / 未达阈值零 LLM）、
 * 接线存在性、dumpEvents、关闭语义（off 不读不判、off→on 拨当前叶积压不判）、分支回退三形态整链。
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const { topicMock, mapMock, emitMock, patchWithBackupMock, settingsStore } = vi.hoisted(() => ({
	topicMock: vi.fn(),
	mapMock: vi.fn(),
	emitMock: vi.fn(),
	patchWithBackupMock: vi.fn(),
	settingsStore: { enabled: true, batchChars: 50, includeSpecs: true, judgeModel: "" } as Record<string, unknown>,
}));
vi.mock("@pi-atelier/shared-utils", () => ({
	getEffectiveConfig: () => ({ config: { ...settingsStore } }),
	patchSettingsSectionWithBackup: patchWithBackupMock,
	SETTINGS_PATH: "/mock/global/settings.json",
}));
patchWithBackupMock.mockImplementation((_section: string, patch: Record<string, unknown>) => {
	Object.assign(settingsStore, patch);
	return { config: { ...settingsStore }, errors: [], backupPath: undefined };
});
vi.mock("@pi-atelier/shared-utils/judge", () => ({
	createJudge: (opts: { label?: string }) => ({ setContext: vi.fn(), judge: opts?.label === "memory-routing-topics" ? topicMock : mapMock }),
}));
vi.mock("../lib/asset-catalog", () => ({
	collectMemoryAssets: () => [
		{ entry: "memory/git-trap--git.md", desc: "git 陷阱判例" },
		{ entry: "memory/win-crlf--crlf.md", desc: "crlf" },
	],
	collectSpecAssets: () => [{ entry: "openspec/specs/cap-a/spec.md", desc: "capA 规格" }],
}));

import { registerRouting } from "../lib/routing-register";
import { MemoryRouter } from "../lib/routing";
import { saveRoutingState } from "../lib/routing-state";

function piStub() {
	const handlers: Record<string, Function[]> = {};
	const commands: Record<string, any> = {};
	return {
		on: (ev: string, fn: Function) => (handlers[ev] ??= []).push(fn),
		registerCommand: (name: string, def: any) => (commands[name] = def),
		events: { emit: emitMock }, sendMessage: vi.fn(), // consumePendingHint 补发空消息走 sendMessage（fail-open catch 桩缺即 false）
		__handlers: handlers,
		__commands: commands,
	} as any;
}

/** 会话 ctx 桩（D7 用例 6/8 要求的 sessionManager 形态） */
function ctxOf(branch: unknown[], sid: string) {
	return { sessionManager: { getSessionId: () => sid, getBranch: () => branch } };
}

const T = 1_700_000_000_000;
const iso = (ms: number) => new Date(ms).toISOString();

function userEntry(text: string, id: string, ms: number) {
	return { type: "message", id, timestamp: iso(ms), message: { role: "user", content: [{ type: "text", text }] } };
}

const toolResultEntry = (id: string, ms: number) =>
	({ type: "message", id, timestamp: iso(ms), message: { role: "toolResult", isError: true, toolName: "bash", content: [{ type: "text", text: "boom" }] } });

beforeEach(() => {
	vi.clearAllMocks();
	Object.assign(settingsStore, { enabled: true, batchChars: 50, includeSpecs: true, judgeModel: "" });
	delete settingsStore.dumpEvents;
	// 命中路径默认值：S1 命名 git 领域、S2 映射回词表词（双词兜住文件名词目两种解析形态）
	topicMock.mockResolvedValue(["git"]);
	mapMock.mockResolvedValue(["git", "git-trap--git"]);
});

describe("turn_end 触发面与激发分流（D7 用例 5）", () => {
	it("有工具结果回合：达阈值即判、命中 emit hint、不置计数（settle 不 continue）", async () => {
		const pi = piStub();
		registerRouting(pi);
		const branch = [userEntry("x".repeat(60), "e1", T), toolResultEntry("e2", T + 1)];
		await pi.__handlers["turn_end"][0]({ toolResults: [{ toolCallId: "t1" }] }, ctxOf(branch, "s-emit"));
		expect(emitMock).toHaveBeenCalledWith("ephemeral:hint", expect.anything());
		const settle = await pi.__handlers["agent_before_settle"][0](pi, {});
		expect((settle as { continue?: boolean }).continue).not.toBe(true);
	});

	it("无工具结果回合：命中置计数、走 settle-continue（单次）", async () => {
		const pi = piStub();
		registerRouting(pi);
		const branch = [userEntry("x".repeat(60), "e1", T)];
		await pi.__handlers["turn_end"][0]({ toolResults: [] }, ctxOf(branch, "s-settle"));
		expect(emitMock).toHaveBeenCalledWith("ephemeral:hint", expect.anything());
		const settle = await pi.__handlers["agent_before_settle"][0](pi, {});
		expect((settle as { continue?: boolean }).continue).toBe(true);
		const again = await pi.__handlers["agent_before_settle"][0](pi, {});
		expect((again as { continue?: boolean }).continue).not.toBe(true);
	});

	it("未达阈值：零判定零 LLM 调用", async () => {
		const pi = piStub();
		registerRouting(pi);
		const spyTrigger = vi.spyOn(MemoryRouter.prototype, "maybeTrigger");
		const branch = [userEntry("short", "e1", T)];
		await pi.__handlers["turn_end"][0]({ toolResults: [] }, ctxOf(branch, "s-thresh"));
		expect(spyTrigger).not.toHaveBeenCalled();
		expect(topicMock).not.toHaveBeenCalled();
	});
});

it("接线存在性（D7 用例 8）：setJudgeContext(ctx) 与 bindSession(sid) 先于判定被调用", async () => {
		const spyCtx = vi.spyOn(MemoryRouter.prototype, "setJudgeContext");
		const spyBind = vi.spyOn(MemoryRouter.prototype, "bindSession");
		const spyTrigger = vi.spyOn(MemoryRouter.prototype, "maybeTrigger");
		const pi = piStub();
		registerRouting(pi);
		const branch = [userEntry("x".repeat(60), "e1", T)];
		const ctx = ctxOf(branch, "s-wire");
		await pi.__handlers["turn_end"][0]({ toolResults: [] }, ctx);
		expect(spyCtx).toHaveBeenCalledWith(ctx);
		expect(spyBind).toHaveBeenCalledWith("s-wire");
		const order = (fn: { mock: { invocationCallOrder: number[] } }) => fn.mock.invocationCallOrder[0];
		expect(order(spyCtx)).toBeLessThan(order(spyTrigger));
		expect(order(spyBind)).toBeLessThan(order(spyTrigger));
});

it("dumpEvents 诊断通道（D7 用例 9）：dumpEvents=true 时 turn_end 落诊断记录", async () => {
		settingsStore.dumpEvents = true;
		const dumpPath = join(homedir(), ".pi/agent/logs/memory-routing-events.jsonl");
		rmSync(dumpPath, { force: true });
		const pi = piStub();
		registerRouting(pi);
		await pi.__handlers["turn_end"][0]({ toolResults: [] }, ctxOf([userEntry("x".repeat(60), "e1", T)], "s-dump"));
		expect(existsSync(dumpPath)).toBe(true);
		expect(readFileSync(dumpPath, "utf8")).toContain('"turn_end"');
});

describe("关闭语义（D7 用例 6 / D5）", () => {
	it("off：不读不判、游标不动；judge 接线不受 gate 拦", async () => {
		settingsStore.enabled = false;
		const spyTrigger = vi.spyOn(MemoryRouter.prototype, "maybeTrigger");
		const spyCursor = vi.spyOn(MemoryRouter.prototype, "setCursor");
		const spyPersist = vi.spyOn(MemoryRouter.prototype, "persistState");
		const spyCtx = vi.spyOn(MemoryRouter.prototype, "setJudgeContext");
		const pi = piStub();
		registerRouting(pi);
		const branch = [userEntry("x".repeat(60), "e1", T)];
		await pi.__handlers["turn_end"][0]({ toolResults: [] }, ctxOf(branch, "s-off"));
		expect(spyTrigger).not.toHaveBeenCalled();
		expect(spyCursor).not.toHaveBeenCalled();
		expect(spyPersist).not.toHaveBeenCalled();
		expect(spyCtx).toHaveBeenCalledTimes(1); // 通用接线先于热读 gate（design D6）
	});

	it("off→on：游标拨当前叶、积压不判（D5 经命令 ctx.sessionManager）", async () => {
		settingsStore.enabled = false;
		const spyCursor = vi.spyOn(MemoryRouter.prototype, "setCursor");
		const spyTrigger = vi.spyOn(MemoryRouter.prototype, "maybeTrigger");
		const pi = piStub();
		registerRouting(pi);
		const branch = [userEntry("x".repeat(60), "e1", T), userEntry("y".repeat(60), "e2", T + 1)];
		await pi.__handlers["turn_end"][0]({ toolResults: [] }, ctxOf(branch, "s-toggle")); // off：积压不判
		expect(spyTrigger).not.toHaveBeenCalled();
		await pi.__commands["memory-routing"].handler("on", { ...ctxOf(branch, "s-toggle"), ui: { notify: vi.fn() } }); // off→on 拨叶
		expect(spyCursor).toHaveBeenCalledWith({ id: "e2", ts: Date.parse(iso(T + 1)) });
		await pi.__handlers["turn_end"][0]({ toolResults: [] }, ctxOf(branch, "s-toggle")); // 重开：积压段为空
		expect(spyTrigger).not.toHaveBeenCalled(); // 积压整段视为已判，不判
	});
});

describe("分支回退整链（D7 用例 3 / tasks §3.7 三形态）", () => {
	it.each([
		{ sid: "s-fb-a", name: "有后继：ghost ts=中段 → 自该时点最早条目起判", cursor: { id: "ghost", ts: T + 1000 }, expectId: "e3" },
		{ sid: "s-fb-b", name: "无后继：ghost ts 晚于全部 → 段空不判不推", cursor: { id: "ghost", ts: T + 60000 }, expectId: null },
		{ sid: "s-fb-c", name: "正常链：游标 id 在链上 → 之后条目判", cursor: { id: "e1", ts: T }, expectId: "e3" },
	])("游标回退：$name", async ({ sid, cursor, expectId }) => {
		topicMock.mockResolvedValue([]); // 纯游标语义：判定不命中，游标照常推进
		saveRoutingState(sid, { readPaths: [], prompted: [], ts: Date.now(), cursor });
		const spyCursor = vi.spyOn(MemoryRouter.prototype, "setCursor");
		const spyTrigger = vi.spyOn(MemoryRouter.prototype, "maybeTrigger");
		const pi = piStub();
		registerRouting(pi);
		const branch = [userEntry("x".repeat(60), "e1", T), userEntry("y".repeat(60), "e2", T + 1000), userEntry("z".repeat(60), "e3", T + 2000)];
		await pi.__handlers["turn_end"][0]({ toolResults: [] }, ctxOf(branch, sid));
		if (expectId === null) {
			expect(spyTrigger).not.toHaveBeenCalled();
			expect(spyCursor).not.toHaveBeenCalled();
		} else {
			expect(spyCursor).toHaveBeenCalledWith(expect.objectContaining({ id: expectId }));
		}
	});
});


