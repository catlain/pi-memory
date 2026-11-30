/**
 * /memory-inject 命令测试 — status/空参数 / off / on / 非法参数
 *
 * 被测入口 registerMemoryHook(pi)（命令注册在其内）。mock 形态照 routing-commands.test.ts：
 * vi.hoisted 包裹 settingsStore，vi.mock("@pi-atelier/shared-utils") 替换
 * getEffectiveConfig / patchSettingsSectionWithBackup / SETTINGS_PATH。
 * memory-prompt.md 真读不 mock node:fs：vitest 下 __dirname 解析为源目录 lib/，
 * path.join(__dirname, "..", "memory-prompt.md") 即 pi-memory/memory-prompt.md（存在非空）。
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const { patchWithBackupMock, settingsStore, SETTINGS_PATH } = vi.hoisted(() => ({
	patchWithBackupMock: vi.fn(),
	settingsStore: { enabled: true } as Record<string, unknown>,
	SETTINGS_PATH: "/mock/global/settings.json",
}));

vi.mock("@pi-atelier/shared-utils", () => ({
	getEffectiveConfig: () => ({ config: { ...settingsStore } }),
	patchSettingsSectionWithBackup: patchWithBackupMock,
	SETTINGS_PATH,
}));

patchWithBackupMock.mockImplementation((_section: string, patch: Record<string, unknown>) => {
	Object.assign(settingsStore, patch);
	return { config: { ...settingsStore }, errors: [], backupPath: undefined };
});

import { registerMemoryHook } from "../lib/memory-hook";
import { DEFAULTS } from "../lib/injection-config";

function piStub() {
	const handlers: Record<string, Function[]> = {};
	const commands: Record<string, any> = {};
	return {
		on: (ev: string, fn: Function) => (handlers[ev] ??= []).push(fn),
		registerCommand: (name: string, def: any) => (commands[name] = def),
		__handlers: handlers,
		__commands: commands,
	} as any;
}

function register() {
	const pi = piStub();
	registerMemoryHook(pi);
	return pi;
}

beforeEach(() => {
	vi.clearAllMocks();
	Object.assign(settingsStore, { enabled: true });
});

describe("/memory-inject 命令", () => {
	it("status 显示生效值与用法，零写入", async () => {
		const pi = register();
		const notify = vi.fn();
		await pi.__commands["memory-inject"].handler("status", { ui: { notify } });
		expect(notify).toHaveBeenCalledTimes(1);
		expect(notify.mock.calls[0][0]).toContain("memoryInjection.enabled = true");
		expect(notify.mock.calls[0][0]).toContain("用法");
		expect(patchWithBackupMock).not.toHaveBeenCalled();
	});

	it("空参数同 status：显示生效值与用法，零写入", async () => {
		const pi = register();
		const notify = vi.fn();
		await pi.__commands["memory-inject"].handler("", { ui: { notify } });
		expect(notify).toHaveBeenCalledTimes(1);
		expect(notify.mock.calls[0][0]).toContain("memoryInjection.enabled = true");
		expect(notify.mock.calls[0][0]).toContain("用法");
		expect(patchWithBackupMock).not.toHaveBeenCalled();
	});

	it("off 后 status 热读显示 false（每 run 现读，不缓存）", async () => {
		const pi = register();
		const notify = vi.fn();
		const ctx = { ui: { notify } };
		await pi.__commands["memory-inject"].handler("off", ctx);
		await pi.__commands["memory-inject"].handler("status", ctx);
		expect(notify).toHaveBeenLastCalledWith(
			expect.stringContaining("memoryInjection.enabled = false"),
			"info",
		);
	});

	it("off 写入成功：notify 含 section 全称、false 与已持久化字样及缓存重建提示", async () => {
		const pi = register();
		const notify = vi.fn();
		await pi.__commands["memory-inject"].handler("off", { ui: { notify } });
		expect(patchWithBackupMock).toHaveBeenCalledTimes(1);
		expect(patchWithBackupMock).toHaveBeenCalledWith(
			"memoryInjection",
			{ enabled: false },
			DEFAULTS,
			{ settingsPath: SETTINGS_PATH },
		);
		expect(notify).toHaveBeenCalledTimes(1);
		expect(notify.mock.calls[0][0]).toContain("memoryInjection.enabled = false");
		expect(notify.mock.calls[0][0]).toContain("已持久化");
		expect(notify.mock.calls[0][0]).toContain("缓存重建");
	});

	it("on 恢复写入：写入 true 并 notify 已持久化", async () => {
		const pi = register();
		const notify = vi.fn();
		const ctx = { ui: { notify } };
		await pi.__commands["memory-inject"].handler("off", ctx);
		await pi.__commands["memory-inject"].handler("on", ctx);
		expect(patchWithBackupMock).toHaveBeenLastCalledWith(
			"memoryInjection",
			{ enabled: true },
			DEFAULTS,
			{ settingsPath: SETTINGS_PATH },
		);
		expect(notify).toHaveBeenLastCalledWith(
			expect.stringContaining("memoryInjection.enabled = true"),
			"info",
		);
		expect(notify.mock.calls[1][0]).toContain("已持久化");
	});

	it("非法参数零写入并提示合法形态", async () => {
		const pi = register();
		const notify = vi.fn();
		await pi.__commands["memory-inject"].handler("foo", { ui: { notify } });
		expect(patchWithBackupMock).not.toHaveBeenCalled();
		expect(notify).toHaveBeenCalledTimes(1);
		expect(notify.mock.calls[0][0]).toContain("无效参数");
		expect(notify.mock.calls[0][0]).toContain("on | off | status");
	});

	// D8/R1「写入校验失败」：errors 非空 = 写盘未发生 → 无回填，notify 失败原因 + 热读当前值
	it("errors 非空：notify 含失败原因与热读当前值，status 热读仍显示旧值", async () => {
		const pi = register();
		const notify = vi.fn();
		const ctx = { ui: { notify } };
		patchWithBackupMock.mockImplementationOnce(() => ({
			config: { enabled: true },
			errors: [
				{
					section: "memoryInjection",
					key: "enabled",
					expectedType: "boolean",
					actualType: "string",
					description: "enabled 期望 boolean，实际 string",
				},
			],
			backupPath: undefined,
		}));

		await pi.__commands["memory-inject"].handler("off", ctx);

		expect(patchWithBackupMock).toHaveBeenCalledTimes(1);
		expect(notify.mock.calls[0][0]).toContain("写入失败");
		expect(notify.mock.calls[0][0]).toContain("enabled 期望 boolean，实际 string");
		expect(notify.mock.calls[0][0]).toContain("memoryInjection.enabled = true");
		// 写盘未发生（settingsStore.enabled 未变）：热读 status 仍显示旧值 true
		await pi.__commands["memory-inject"].handler("status", ctx);
		expect(notify).toHaveBeenLastCalledWith(
			expect.stringContaining("memoryInjection.enabled = true"),
			"info",
		);
	});
});
