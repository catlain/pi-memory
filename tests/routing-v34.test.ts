/**
 * v3.4：enabled 三处检查（热读/emit 前；快照级拦截随入池拆除，等价为 turn_end 入口早退）+ 已提示集合 + settle-continue 消费语义。
 * 判定输入单源化适配（tasks §4.2）：accumulate 已拆除，整形行文本直接驱动 maybeTrigger；
 * 入池级断言（poolChars）等价迁移到接线形态（turn_end 游标段整形入口）。
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const { judgeMock, emitMock, notifyMock, patchWithBackupMock, settingsStore } = vi.hoisted(() => ({
	judgeMock: vi.fn(),
	emitMock: vi.fn(),
	notifyMock: vi.fn(),
	patchWithBackupMock: vi.fn(),
	// 模拟磁盘 settings：patch 写入 → loadConfig 热读回看（读写对称）
	settingsStore: { enabled: true, batchChars: 50, includeSpecs: true, judgeModel: "" } as Record<string, unknown>,
}));

vi.mock("@pi-atelier/shared-utils", () => ({
	getEffectiveConfig: () => ({ config: { ...settingsStore } }),
	patchSettingsSectionWithBackup: patchWithBackupMock,
	SETTINGS_PATH: "/mock/global/settings.json",
}));
// 读写对称：写盘成功时 errors 恒空 + backupPath（PatchBackupResult 契约，D8）
patchWithBackupMock.mockImplementation((_section: string, patch: Record<string, unknown>) => {
	Object.assign(settingsStore, patch);
	return { config: { ...settingsStore }, errors: [], backupPath: undefined };
});

vi.mock("@pi-atelier/shared-utils/judge", () => ({
	createJudge: () => ({ setContext: vi.fn(), judge: judgeMock }),
}));
vi.mock("../lib/asset-catalog", () => ({
	collectMemoryAssets: () => [
		{ entry: "memory/git-trap--git.md", desc: "git 陷阱判例" },
		{ entry: "memory/win-crlf--crlf.md", desc: "crlf" },
	],
	collectSpecAssets: () => [{ entry: "openspec/specs/cap-a/spec.md", desc: "capA 规格" }],
}));

import { MemoryRouter } from "../lib/routing";
import { registerRouting } from "../lib/routing-register";

function piStub() {
	const handlers: Record<string, Array<(...args: unknown[]) => unknown>> = {};
	return {
		on: (name: string, fn: (...args: unknown[]) => unknown) => {
			(handlers[name] ??= []).push(fn);
		},
		registerCommand: (cmd: { name: string }) => {
			handlers[`__cmd_${cmd.name}`] = [() => undefined];
		},
		__handlers: handlers,
		events: { emit: emitMock },
		sendMessage: vi.fn(),
	} as any;
}

const longText = "x".repeat(60);

/** 判定批直驱形态：整形行文本（lib/entry-shaping 形态标记）直接喂 maybeTrigger */
const shapedBatch = (...lines: string[]) => ({ lines });

/** turn_end 接线用例 ctx：sessionManager.getBranch() 供游标段整形 */
function turnCtx(entries: unknown[]): unknown {
	return { sessionManager: { getSessionId: () => "v34-b4a-sid", getBranch: () => entries } };
}

/** 会话条目 fixture（SessionEntry.message 形态 + 游标 D3 所需 id/timestamp） */
function msgEntry(role: string, content: unknown, id: string, timestamp: string): unknown {
	return { type: "message", message: { role, content }, id, timestamp };
}

const T0 = "2026-01-01T00:00:00.000Z";
const T1 = "2026-01-01T00:00:01.000Z";

let router: MemoryRouter;
beforeEach(() => {
	vi.clearAllMocks();
	Object.assign(settingsStore, { enabled: true, batchChars: 50, includeSpecs: true, judgeModel: "" }); // 磁盘模拟重置
	router = new MemoryRouter("/w", { enabled: true, batchChars: 50, includeSpecs: true, judgeModel: "" });
});

describe("v3.4：enabled 三处检查 + 已提示集合 + settle-continue", () => {
	it("off 后：热读拦截——零判定零 emit", async () => {
		settingsStore.enabled = false; // 模拟另一会话 off（磁盘变更）
		judgeMock.mockResolvedValue(["git"]);
		await router.maybeTrigger(piStub(), shapedBatch(`[叙述] ${longText}`)); // 热读到 off → 直接 return，不判定
		expect(judgeMock).not.toHaveBeenCalled();
		expect(emitMock).not.toHaveBeenCalled();
	});

	it("off 后 turn_end 入口早退：不读条目、不整形、不判定（D5）", async () => {
		settingsStore.enabled = false;
		const pi = piStub();
		registerRouting(pi);
		const ctx = turnCtx([msgEntry("assistant", [{ type: "text", text: longText }], "e1", T0)]);
		await pi.__handlers["turn_end"][0]({}, ctx);
		expect(judgeMock).not.toHaveBeenCalled();
		expect(emitMock).not.toHaveBeenCalled();
	});

	it("已提示集合：同资产二次命中不重弹", async () => {
		judgeMock.mockResolvedValue(["git"]);
		await router.maybeTrigger(piStub(), shapedBatch(`[叙述] ${longText}`));
		expect(emitMock).toHaveBeenCalledTimes(1);
		// 第二批同关键词：git-trap 已提示过 → 剔除（win-crlf 剩下仍 emit 但内容不含 git-trap）
		await router.maybeTrigger(piStub(), shapedBatch(`[叙述] ${"y".repeat(60)} git git`));
		const second = emitMock.mock.calls[1]?.[0] as { text: string } | undefined;
		if (second) expect(second.text).not.toContain("git-trap"); // 若仍命中其他资产，不含已提示者
	});

	it("settle-continue：emit 后计数可消费一次，二次消费为 false", async () => {
		judgeMock.mockResolvedValue(["git"]);
		await router.maybeTrigger(piStub(), shapedBatch(`[叙述] ${longText}`));
		expect(emitMock).toHaveBeenCalledTimes(1);
		expect(router.consumePendingHint(piStub())).toBe(true); // settle 读到 → 补发空消息 → continue
		expect(router.consumePendingHint(piStub())).toBe(false); // 单次消费 → 收敛
	});

	it("回归：工具循环中间（endOfTurn=false）不置计数——防空消息被 flush 后非法 continue", async () => {
		judgeMock.mockResolvedValue(["git"]);
		settingsStore.enabled = true;
		await router.maybeTrigger(piStub(), shapedBatch(`[叙述] ${longText}`), { endOfTurn: false }); // 工具循环中间
		expect(emitMock).toHaveBeenCalledTimes(1); // hint 照常 emit（由下一次循环请求自然 drain）
		expect(router.consumePendingHint(piStub())).toBe(false); // 但不走 settle 链路 → 永不非法 continue
	});

	it("回归：settle 消费时补发 sendMessage（队列燃料）", async () => {
		judgeMock.mockResolvedValue(["git"]);
		settingsStore.enabled = true;
		const pi = piStub();
		await router.maybeTrigger(pi, shapedBatch(`[叙述] ${longText}`), { endOfTurn: true }); // 回合末
		expect(pi.sendMessage).not.toHaveBeenCalled(); // emit 时不再发（防被中途 flush）
		const ok = router.consumePendingHint(pi);
		expect(ok).toBe(true);
		expect(pi.sendMessage).toHaveBeenCalledTimes(1); // settle 时补发——队列有货，continue 合法
	});

	it("成功 toolResult 全文不入批（read 污染源修复）：判定输入只含叙述整形行", async () => {
		const pi = piStub();
		registerRouting(pi);
		const ctx = turnCtx([
			msgEntry("toolResult", [{ type: "text", text: "# 某记忆文件全文".repeat(30) }], "e0", T0), // 成功结果（isError 缺省）
			msgEntry("assistant", [{ type: "text", text: longText }], "e1", T1),
		]);
		await pi.__handlers["turn_end"][0]({}, ctx);
		expect(judgeMock).toHaveBeenCalledTimes(2); // 判定发生（叙述行超阈值）
		for (const call of judgeMock.mock.calls) {
			expect(JSON.stringify(call)).not.toContain("# 某记忆文件全文"); // 全文没进任何 judge 输入
		}
	});
});
