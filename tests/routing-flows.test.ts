/**
 * routing 直驱组（判定流程主体验，接线组见 routing-flows-wiring.test.ts）：
 * 整形批直驱判定（判定输入单源化，tasks §4.2 驱动面适配）→ 关键词匹配 → ephemeral 注入；
 * fail-open / 幂等。阈值判定与游标推进在 turn_end handler（routing-register windowBatch），直驱组不触。
 * 持久化隔离依赖 tests/setup/global-isolation.ts 的 STATE_DIR 沙箱重定向，无需 mock routing-state。
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const { topicMock, mapMock, emitMock, patchWithBackupMock, settingsStore } = vi.hoisted(() => ({
	topicMock: vi.fn(),
	mapMock: vi.fn(),
	emitMock: vi.fn(),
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
	// 两段判定：工厂按 label 分流（S1 提取领域名 / S2 词表映射）
	createJudge: (opts: { label?: string }) => ({ setContext: vi.fn(), judge: opts?.label === "memory-routing-topics" ? topicMock : mapMock }),
}));
vi.mock("../lib/asset-catalog", () => ({
	collectMemoryAssets: () => [
		{ entry: "memory/git-trap--git.md", desc: "git 陷阱判例" },
		{ entry: "memory/win-crlf--crlf.md", desc: "crlf" },
	],
	collectSpecAssets: () => [{ entry: "openspec/specs/cap-a/spec.md", desc: "capA 规格" }],
}));

import { MemoryRouter } from "../lib/routing";

function piStub() {
	const handlers: Record<string, Function[]> = {};
	const commands: Record<string, any> = {};
	return {
		on: (ev: string, fn: Function) => (handlers[ev] ??= []).push(fn),
		registerCommand: (name: string, def: any) => (commands[name] = def),
		events: { emit: emitMock },
		__handlers: handlers,
		__commands: commands,
	} as any;
}

const longText = "x".repeat(60);

/** 判定批直驱形态：整形行文本（lib/entry-shaping 形态标记）直接喂 maybeTrigger */
const shapedBatch = (...lines: string[]) => ({ lines });

let router: MemoryRouter;
beforeEach(() => {
	vi.clearAllMocks();
	Object.assign(settingsStore, { enabled: true, batchChars: 50, includeSpecs: true, judgeModel: "" }); // 磁盘模拟重置
	topicMock.mockResolvedValue(["git"]);
	mapMock.mockResolvedValue(["git"]);
	router = new MemoryRouter("/w", { enabled: true, batchChars: 50, includeSpecs: true, judgeModel: "" });
});

describe("判定触发（整形批直驱）", () => {
	it("叙述行满阈值触发判定", async () => {
		mapMock.mockResolvedValue(["git 陷阱"]);
		await router.maybeTrigger(piStub(), shapedBatch(`[叙述] ${longText}`));
		expect(mapMock).toHaveBeenCalledTimes(1);
	});

	it("同一批不重复判定（judgedBatches 幂等）", async () => {
		// maybeTrigger 无阈值 gate（阈值判定在 turn_end handler 的 windowBatch）；幂等去重防同批重判
		mapMock.mockResolvedValue([]);
		await router.maybeTrigger(piStub(), shapedBatch(`[叙述] ${longText}`));
		await router.maybeTrigger(piStub(), shapedBatch(`[叙述] ${longText}`));
		expect(mapMock).toHaveBeenCalledTimes(1);
	});

	it("工具摘要行计字符触发判定", async () => {
		mapMock.mockResolvedValue([]);
		await router.maybeTrigger(piStub(), shapedBatch(`[tool] bash: command=${longText}`));
		expect(mapMock).toHaveBeenCalledTimes(1);
		expect(String(topicMock.mock.calls[0][0].text)).toContain("[tool] bash:");
	});

	it("报错工具行入批（[tool✗]），成功结果行不入批", async () => {
		// 旧三信号源已拆：报错工具结果的整形入批口径见 entry-shaping shapeEntry（isError=true → [tool✗] 行；成功 → 零行）
		mapMock.mockResolvedValue([]);
		await router.maybeTrigger(piStub(), shapedBatch(`[tool✗] bash → ETARGET No matching version ${"y".repeat(80)}`));
		expect(mapMock).toHaveBeenCalledTimes(1);
		const text = String(topicMock.mock.calls[0][0].text);
		expect(text).toContain("[tool✗] bash → ETARGET");
		expect(text).not.toContain("content...");
	});

});

describe("关键词匹配与 ephemeral 注入", () => {
	it("关键词命中 → 未读资产 → ephemeral:hint 发出", async () => {
		mapMock.mockResolvedValue(["git"]);
		await router.maybeTrigger(piStub(), shapedBatch(`[叙述] ${longText}`));
		expect(emitMock).toHaveBeenCalledTimes(1);
		expect(emitMock.mock.calls[0][0]).toContain("ephemeral:hint");
		expect(String(emitMock.mock.calls[0][1].text)).toContain("memory/git-trap--git.md");
	});

	it("关键词零命中 → 静默无提醒", async () => {
		mapMock.mockResolvedValue(["量子纠缠"]);
		await router.maybeTrigger(piStub(), shapedBatch(`[叙述] ${longText}`));
		expect(emitMock).not.toHaveBeenCalled();
	});

	it("命中资产全部已读 → 无提醒", async () => {
		mapMock.mockResolvedValue(["git 陷阱"]);
		router.readTracker.recordRead("read", { path: "/w/memory/git-trap--git.md" }, false);
		await router.maybeTrigger(piStub(), shapedBatch(`[叙述] ${longText}`));
		expect(emitMock).not.toHaveBeenCalled();
	});

	it("判定返回无/空 → 静默", async () => {
		mapMock.mockResolvedValue([]);
		await router.maybeTrigger(piStub(), shapedBatch(`[叙述] ${longText}`));
		expect(emitMock).not.toHaveBeenCalled();
	});

	it("判定抛错 → fail-open 不炸", async () => {
		mapMock.mockResolvedValue([]);
		topicMock.mockRejectedValue(new Error("judge down"));
		await expect(router.maybeTrigger(piStub(), shapedBatch(`[叙述] ${longText}`))).resolves.toBeUndefined();
	});
});
