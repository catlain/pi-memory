/**
 * routing 超窗测试（tasks §3.7 / design D4 窗口语义，自 routing-trigger.test.ts 拆出行数治理）：
 * - 行级兜底（3.1 收尾）：单条目整形 > HARD_CAP 时按行自尾向前保留至 ≤ HARD_CAP（对齐原信号池「超限只留最近行」）；
 * - 条目级取窗：多条目段整形 > HARD_CAP 时从最近条目向前保留 ≤HARD_CAP 的最长条目段，窗口外更早条目视为已判丢弃。
 * 桩形态与 routing-trigger.test.ts 同款；沙箱隔离经 tests/setup/global-isolation.ts。
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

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
	// 窗口用例不依赖命中，mock 两段判定仅防真实 LLM 调用
	createJudge: (opts: { label?: string }) => ({ setContext: vi.fn(), judge: opts?.label === "memory-routing-topics" ? topicMock : mapMock }),
}));
vi.mock("../lib/asset-catalog", () => ({
	collectMemoryAssets: () => [],
	collectSpecAssets: () => [],
}));

import { registerRouting } from "../lib/routing-register";
import { MemoryRouter } from "../lib/routing";
import { HARD_CAP } from "../lib/entry-shaping";

const emitMockRef = () => emitMock; // 保留引用面一致（emit 不在本文件断言）

function piStub() {
	const handlers: Record<string, Function[]> = {};
	return {
		on: (ev: string, fn: Function) => (handlers[ev] ??= []).push(fn),
		registerCommand: () => {},
		events: { emit: emitMockRef() },
		__handlers: handlers,
	} as any;
}

function ctxOf(branch: unknown[], sid: string) {
	return { sessionManager: { getSessionId: () => sid, getBranch: () => branch } };
}

const T = 1_700_000_000_000;
const iso = (ms: number) => new Date(ms).toISOString();
const customEntry = (content: unknown, id: string, ms: number) => ({ type: "custom_message", id, timestamp: iso(ms), content });

beforeEach(() => {
	vi.clearAllMocks();
	Object.assign(settingsStore, { enabled: true, batchChars: 50, includeSpecs: true, judgeModel: "" });
	topicMock.mockResolvedValue([]);
	mapMock.mockResolvedValue([]);
});

describe("超窗（3.1 收尾 / design D4）", () => {
	it("行级兜底：单条目整形 > HARD_CAP 按行自尾保留至 ≤ HARD_CAP", async () => {
		const pi = piStub();
		registerRouting(pi);
		const blocks = Array.from({ length: 4 }, (_, i) => ({ type: "text", text: `BLK${i}:${"x".repeat(1880)}` })); // 4×1885=7540>6000
		const spyTrigger = vi.spyOn(MemoryRouter.prototype, "maybeTrigger");
		await pi.__handlers["turn_end"][0]({ toolResults: [] }, ctxOf([customEntry(blocks, "c1", T)], "s-linecap"));
		expect(spyTrigger).toHaveBeenCalledTimes(1);
		const batch = spyTrigger.mock.calls[0][1] as { lines: string[]; chars: number };
		expect(batch.lines.length).toBe(3); // 尾部 3 块 = 5655 ≤ 6000（首块挤出不保留）
		expect(batch.chars).toBe(5655);
		expect(batch.lines.join("\n")).not.toContain("BLK0");
		expect(batch.lines.join("\n")).toContain("BLK3");
	});

	it("条目级取窗：多条目段 > HARD_CAP 取最近条目段（D4）", async () => {
		const pi = piStub();
		registerRouting(pi);
		const mk = (i: number) => customEntry(`E${i}:${"x".repeat(2500)}`, `c${i}`, T + i); // 原文 2504 字，整形截 LINE_CAP → 每条 2000
		const spyTrigger = vi.spyOn(MemoryRouter.prototype, "maybeTrigger");
		await pi.__handlers["turn_end"][0]({ toolResults: [] }, ctxOf([mk(0), mk(1), mk(2), mk(3)], "s-entrycap"));
		const batch = spyTrigger.mock.calls[0][1] as { lines: string[]; chars: number };
		expect(batch.lines.length).toBe(3); // 截后 4×2000=8000>6000 → 取最近 3 条 [c1,c2,c3]=6000，c0 挤出
		expect(batch.chars).toBe(6000);
		expect(batch.lines.join("\n")).not.toContain("E0:");
		expect(batch.lines.join("\n")).toContain("E1:");
		expect(batch.lines.join("\n")).toContain("E3:");
	});
});
