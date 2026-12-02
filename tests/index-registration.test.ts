/**
 * index.ts 测试 — 工具注册
 *
 * 验证 memoryToolsExtension 正确注册五个工具
 * （memory_index / memory_update + 写入面三新工具 memory_edit / memory_delete / memory_rename，
 *   注册逻辑下沉 lib/register-write-tools.ts）。
 *
 * shared-utils 整体 mock：registerRouting 注册期 loadConfig → getEffectiveConfig
 * 走真实现会环境耦合真全局 settings.json（测试不纯净且有隐式外部依赖），
 * 替换为受控 settingsStore 按 section 取值。
 */

import { describe, expect, it, vi } from "vitest";

// ── Mock @pi-atelier/shared-utils（消除对全局 settings.json 的环境耦合）──

const { settingsStore } = vi.hoisted(() => ({
	// 模拟全局 settings.json 按 section 存储；覆盖 registerRouting 注册期 loadConfig 所需字段
	settingsStore: {
		memoryRouting: { enabled: true, batchChars: 50, includeSpecs: true, judgeModel: "" },
		memoryInjection: { enabled: true },
	} as Record<string, unknown>,
}));

vi.mock("@pi-atelier/shared-utils", () => ({
	getEffectiveConfig: (section: string) => ({
		config: { ...((settingsStore as Record<string, Record<string, unknown>>)[section] ?? {}) },
	}),
	patchSettingsSectionWithBackup: vi.fn(),
	SETTINGS_PATH: "/mock/global/settings.json",
}));

describe("工具注册", () => {
	it("注册五个工具（memory_index / memory_update / memory_edit / memory_delete / memory_rename）", async () => {
		const registerTool = vi.fn();
		const on = vi.fn();
		const mockPi = { registerTool, on, registerCommand: vi.fn() };

		const mod = await import("../index");
		mod.default(mockPi as any);

		expect(registerTool).toHaveBeenCalledTimes(5);
		const names = registerTool.mock.calls.map((c: any[]) => c[0].name);
		expect(names).toContain("memory_index");
		expect(names).toContain("memory_update");
		expect(names).toContain("memory_edit");
		expect(names).toContain("memory_delete");
		expect(names).toContain("memory_rename");
	});

	it("工具 description 为字符串", async () => {
		const registerTool = vi.fn();
		const on = vi.fn();
		const mockPi = { registerTool, on, registerCommand: vi.fn() };

		const mod = await import("../index");
		mod.default(mockPi as any);

		for (const call of registerTool.mock.calls) {
			const tool = call[0];
			expect(typeof tool.label).toBe("string");
			expect(typeof tool.description).toBe("string");
			expect(tool.description.length).toBeGreaterThan(0);
		}
	});

	it("工具参数 schema 正确", async () => {
		const registerTool = vi.fn();
		const on = vi.fn();
		const mockPi = { registerTool, on, registerCommand: vi.fn() };

		const mod = await import("../index");
		mod.default(mockPi as any);

		const indexTool = registerTool.mock.calls.find(
			(c: any[]) => c[0].name === "memory_index",
		)![0];
		expect(indexTool.parameters).toBeTruthy();

		const updateTool = registerTool.mock.calls.find(
			(c: any[]) => c[0].name === "memory_update",
		)![0];
		expect(updateTool.parameters).toBeTruthy();

		for (const name of ["memory_edit", "memory_delete", "memory_rename"]) {
			const tool = registerTool.mock.calls.find((c: any[]) => c[0].name === name)![0];
			expect(tool.parameters).toBeTruthy();
		}
	});
});
