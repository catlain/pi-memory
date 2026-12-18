/**
 * /memory-routing 命令：数字参数 = batchChars 持久化 / on/off / 非法参数。
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const { emitMock, patchWithBackupMock, settingsStore } = vi.hoisted(() => ({
	emitMock: vi.fn(),
	patchWithBackupMock: vi.fn(),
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
vi.mock("../lib/asset-catalog", () => ({
	collectMemoryAssets: () => [
		{ entry: "memory/git-trap--git.md", desc: "git 陷阱判例" },
		{ entry: "memory/win-crlf--crlf.md", desc: "crlf" },
	],
	collectSpecAssets: () => [{ entry: "openspec/specs/cap-a/spec.md", desc: "capA 规格" }],
}));

import { registerRouting } from "../lib/routing-register";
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

beforeEach(() => {
	vi.clearAllMocks();
	Object.assign(settingsStore, { enabled: true, batchChars: 50, includeSpecs: true, judgeModel: "" });
});

describe("命令（字符阈值语义 + 持久化）", () => {
	it("数字参数 = batchChars 持久化", async () => {
		const pi = piStub();
		registerRouting(pi);
		const notify = vi.fn();
		await pi.__commands["memory-routing"].handler("1500", { ui: { notify } });
		expect(notify).toHaveBeenCalledWith(expect.stringContaining("batchChars = 1500"), "info");
		expect(patchWithBackupMock).toHaveBeenCalledWith(
			"memoryRouting",
			{ batchChars: 1500 },
			expect.anything(),
			expect.anything(),
		);
	});

	it("on/off 持久化并即时生效", async () => {
		const pi = piStub();
		registerRouting(pi);
		const notify = vi.fn();
		const ctx = { ui: { notify } };
		await pi.__commands["memory-routing"].handler("off", ctx);
		expect(patchWithBackupMock).toHaveBeenCalledWith(
			"memoryRouting",
			{ enabled: false },
			expect.anything(),
			expect.anything(),
		);
		expect(notify).toHaveBeenCalledWith(expect.stringContaining("enabled = false"), "info");
		await pi.__commands["memory-routing"].handler("", ctx);
		expect(notify).toHaveBeenLastCalledWith(expect.stringContaining("enabled=false"), "info");
	});

	it("非法参数报错（含范围提示）", async () => {
		const pi = piStub();
		registerRouting(pi);
		const notify = vi.fn();
		await pi.__commands["memory-routing"].handler("abc", { ui: { notify } });
		expect(notify).toHaveBeenCalledWith(expect.stringContaining("无效参数"), "info");
	});

	// D8/R1「写入校验失败」：errors 非空 = 写盘未发生 → 不回填内存态，notify 失败原因 + 热读当前值
	const schemaError = {
		section: "memoryRouting",
		key: "enabled",
		expectedType: "boolean",
		actualType: "string",
		description: "enabled 期望 boolean，实际 string",
	};

	it("errors 非空（on/off）：不调 setConfig、notify 含失败原因与热读当前值", async () => {
		const pi = piStub();
		registerRouting(pi);
		const notify = vi.fn();
		const setConfigSpy = vi.spyOn(MemoryRouter.prototype, "setConfig");
		patchWithBackupMock.mockImplementationOnce(() => ({
			config: { enabled: true, batchChars: 50, includeSpecs: true, judgeModel: "" },
			errors: [schemaError],
			backupPath: undefined,
		}));

		await pi.__commands["memory-routing"].handler("off", { ui: { notify } });

		expect(setConfigSpy).not.toHaveBeenCalled();
		expect(notify).toHaveBeenCalledWith(expect.stringContaining("写入失败"), "info");
		expect(notify).toHaveBeenCalledWith(expect.stringContaining("enabled 期望 boolean，实际 string"), "info");
		expect(notify).toHaveBeenCalledWith(expect.stringContaining("memoryRouting.enabled = true"), "info");
	});

	it("errors 非空（数字阈值）：notify 含失败原因与热读当前值、不写盘", async () => {
		const pi = piStub();
		registerRouting(pi);
		const notify = vi.fn();
		patchWithBackupMock.mockImplementationOnce(() => ({
			config: { enabled: true, batchChars: 50, includeSpecs: true, judgeModel: "" },
			errors: [
				{ ...schemaError, key: "batchChars", description: "batchChars 期望 number，实际 string" },
			],
			backupPath: undefined,
		}));

		await pi.__commands["memory-routing"].handler("1500", { ui: { notify } });

		expect(patchWithBackupMock).toHaveBeenCalledWith(
			"memoryRouting",
			{ batchChars: 1500 },
			expect.anything(),
			expect.anything(),
		);
		expect(notify).toHaveBeenCalledWith(expect.stringContaining("写入失败"), "info");
		expect(notify).toHaveBeenCalledWith(expect.stringContaining("batchChars 期望 number，实际 string"), "info");
		expect(notify).toHaveBeenCalledWith(expect.stringContaining("memoryRouting.batchChars = 50"), "info");
	});
});

// ── on→off→on 游标拨叶（tasks 4.2 / design D5）：断言形态与条目夹具参照 tests/routing-trigger.test.ts「关闭语义」off→on 用例 ──
const T = 1_700_000_000_000;
const iso = (ms: number) => new Date(ms).toISOString();
const userEntry = (text: string, id: string, ms: number) =>
	({ type: "message", id, timestamp: iso(ms), message: { role: "user", content: [{ type: "text", text }] } });
const ctxOf = (branch: unknown[], sid: string) => ({ sessionManager: { getSessionId: () => sid, getBranch: () => branch } });

describe("on→off→on 游标拨叶（design D5）", () => {
	it("off→on：setCursor 以当前叶末条游标调用（ctx 携带 sessionManager + ui.notify）", async () => {
		settingsStore.enabled = false;
		const spyCursor = vi.spyOn(MemoryRouter.prototype, "setCursor");
		const pi = piStub();
		registerRouting(pi);
		const branch = [userEntry("x".repeat(60), "e1", T), userEntry("y".repeat(60), "e2", T + 1)];
		await pi.__commands["memory-routing"].handler("on", { ...ctxOf(branch, "s-leaf"), ui: { notify: vi.fn() } });
		expect(spyCursor).toHaveBeenCalledWith({ id: "e2", ts: Date.parse(iso(T + 1)) });
	});

	it("已是 on 重复 on：setCursor 不被调用（D5「off→on 切换」语义边界——重复拨叶会跳过未判段）", async () => {
		const spyCursor = vi.spyOn(MemoryRouter.prototype, "setCursor");
		const pi = piStub();
		registerRouting(pi);
		await pi.__commands["memory-routing"].handler("on", { ui: { notify: vi.fn() } });
		expect(spyCursor).not.toHaveBeenCalled();
	});

	it("off→on 后同 branch turn_end：积压整段视为已判不判（maybeTrigger 不被调）", async () => {
		settingsStore.enabled = false;
		const spyTrigger = vi.spyOn(MemoryRouter.prototype, "maybeTrigger");
		const pi = piStub();
		registerRouting(pi);
		const branch = [userEntry("x".repeat(60), "e1", T), userEntry("y".repeat(60), "e2", T + 1)];
		const ctx = { ...ctxOf(branch, "s-reopen"), ui: { notify: vi.fn() } };
		await pi.__handlers["turn_end"][0]({ toolResults: [] }, ctx); // off：热读 gate 拦截
		await pi.__commands["memory-routing"].handler("on", ctx); // off→on 拨当前叶
		await pi.__handlers["turn_end"][0]({ toolResults: [] }, ctx); // 重开：游标已在末条、积压段空
		expect(spyTrigger).not.toHaveBeenCalled();
	});
});
