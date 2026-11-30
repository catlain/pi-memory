/**
 * injection-config.ts 单元测试 — DEFAULTS / 三层合并透传 / fail-open 回落 / WithBackup 写路径
 *
 * 三层合并（defaults → 全局 → 项目）本身是 @pi-atelier/shared-utils 的职责：这里整体
 * vi.mock 该模块，getEffectiveConfig 按 settingsStore 返回 { config }，只验证
 * loadInjectionConfig 自己的三件事：DEFAULTS 展开 / try-catch 回落 / 非 boolean 归一。
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const { getEffectiveMock, patchWithBackupMock, settingsStore, SETTINGS_PATH } = vi.hoisted(() => ({
	getEffectiveMock: vi.fn(),
	patchWithBackupMock: vi.fn(),
	settingsStore: { enabled: true } as Record<string, unknown>,
	SETTINGS_PATH: "/mock/global/settings.json",
}));

vi.mock("@pi-atelier/shared-utils", () => ({
	getEffectiveConfig: getEffectiveMock,
	patchSettingsSectionWithBackup: patchWithBackupMock,
	SETTINGS_PATH,
}));

import { DEFAULTS, loadInjectionConfig, setInjectionConfig } from "../lib/injection-config";

beforeEach(() => {
	vi.clearAllMocks();
	Object.assign(settingsStore, { enabled: true });
});

describe("DEFAULTS", () => {
	it("默认 enabled = true", () => {
		expect(DEFAULTS).toEqual({ enabled: true });
	});
});

describe("loadInjectionConfig（三层合并透传 + fail-open）", () => {
	it("全局层 on：config.enabled = true 透传", () => {
		getEffectiveMock.mockReturnValue({ config: { enabled: true } });
		expect(loadInjectionConfig("/proj")).toEqual({ enabled: true });
	});

	it("项目层 off 覆盖全局 on：透传 false（三层合并在 shared-utils 内完成）", () => {
		getEffectiveMock.mockReturnValue({ config: { enabled: false } });
		expect(loadInjectionConfig("/proj")).toEqual({ enabled: false });
		expect(getEffectiveMock).toHaveBeenCalledWith(
			"memoryInjection",
			{ ...DEFAULTS },
			"/proj",
		);
	});

	it("字段缺失（config 空对象）：展开 DEFAULTS 得 true", () => {
		getEffectiveMock.mockReturnValue({ config: {} });
		expect(loadInjectionConfig("/proj")).toEqual({ enabled: true });
	});

	it("settings.json 非法 JSON（读取抛异常）：回落 true，不外抛", () => {
		getEffectiveMock.mockImplementation(() => {
			throw new SyntaxError("Unexpected token i in JSON");
		});
		expect(() => loadInjectionConfig("/proj")).not.toThrow();
		expect(loadInjectionConfig("/proj")).toEqual({ enabled: true });
	});

	it("非 boolean 存储值（字符串）归一回落 true", () => {
		getEffectiveMock.mockReturnValue({ config: { enabled: "false" } });
		expect(loadInjectionConfig("/proj")).toEqual({ enabled: true });
	});

	it("非 boolean 存储值（数字）归一回落 true", () => {
		getEffectiveMock.mockReturnValue({ config: { enabled: 0 } });
		expect(loadInjectionConfig("/proj")).toEqual({ enabled: true });
	});
});

describe("setInjectionConfig（写路径 WithBackup）", () => {
	it("经 patchSettingsSectionWithBackup 写入，显式传全局 settingsPath", () => {
		patchWithBackupMock.mockReturnValue({
			config: { ...DEFAULTS, enabled: false },
			errors: [],
			backupPath: undefined,
		});
		const r = setInjectionConfig({ enabled: false });
		expect(patchWithBackupMock).toHaveBeenCalledWith(
			"memoryInjection",
			{ enabled: false },
			DEFAULTS,
			{ settingsPath: SETTINGS_PATH },
		);
		expect(r.config).toEqual({ enabled: false });
		expect(r.errors).toEqual([]);
	});
});
