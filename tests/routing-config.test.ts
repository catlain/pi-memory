/**
 * routing-config.ts 单元测试 — DEFAULTS / loadConfig fail-open 回落
 *
 * settings.json 非法 JSON 时 getEffectiveConfig 的 sources 追踪段直接 throw（shared-utils
 * 无容错）：loadConfig 包 try/catch 回落 DEFAULTS；registerRouting 顶层裸调 loadConfig
 * 构造 MemoryRouter，注册链路不得因 settings 损坏炸掉（扩展注册不受损）。
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const { getEffectiveMock, patchWithBackupMock, settingsStore, SETTINGS_PATH } = vi.hoisted(() => ({
	getEffectiveMock: vi.fn(),
	patchWithBackupMock: vi.fn(),
	settingsStore: { enabled: true, batchChars: 50, includeSpecs: true, judgeModel: "" } as Record<string, unknown>,
	SETTINGS_PATH: "/mock/global/settings.json",
}));

vi.mock("@pi-atelier/shared-utils", () => ({
	getEffectiveConfig: getEffectiveMock,
	patchSettingsSectionWithBackup: patchWithBackupMock,
	SETTINGS_PATH,
}));
// routing-register → routing → asset-catalog（扫盘），测试隔离不读真实文件系统
vi.mock("../lib/asset-catalog", () => ({
	collectMemoryAssets: () => [],
	collectSpecAssets: () => [],
}));

import { DEFAULTS, loadConfig } from "../lib/routing-config";
import { registerRouting } from "../lib/routing-register";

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

beforeEach(() => {
	vi.clearAllMocks();
	Object.assign(settingsStore, { enabled: true, batchChars: 50, includeSpecs: true, judgeModel: "" });
});

describe("DEFAULTS", () => {
	it("默认值：enabled=true / batchChars=5000 / includeSpecs=true / judgeModel 空", () => {
		expect(DEFAULTS).toEqual({ enabled: true, batchChars: 5000, includeSpecs: true, judgeModel: "" });
	});
});

describe("loadConfig fail-open（settings.json 损坏）", () => {
	it("getEffectiveConfig 抛异常（非法 JSON）：回落 DEFAULTS 且不外抛", () => {
		getEffectiveMock.mockImplementation(() => {
			throw new SyntaxError("Unexpected token i in JSON");
		});
		expect(() => loadConfig("/proj")).not.toThrow();
		expect(loadConfig("/proj")).toEqual(DEFAULTS);
	});

	it("registerRouting 在该异常下不炸：扩展注册链路完整（钩子 + 命令在位）", () => {
		getEffectiveMock.mockImplementation(() => {
			throw new SyntaxError("Unexpected token i in JSON");
		});
		const pi = piStub();
		expect(() => registerRouting(pi)).not.toThrow();
		expect(pi.__commands["memory-routing"]).toBeDefined();
		expect(typeof pi.__commands["memory-routing"].handler).toBe("function");
		// 触发点迁移（design D6）：原 message_end handler 迁至 turn_end，注册面四钩子逐一在位
		expect(pi.__handlers["turn_end"].length).toBeGreaterThan(0);
		expect(pi.__handlers["agent_before_settle"].length).toBeGreaterThan(0);
		expect(pi.__handlers["tool_execution_start"].length).toBeGreaterThan(0);
		expect(pi.__handlers["tool_result"].length).toBeGreaterThan(0);
	});
});

describe("loadConfig 正常路径（fail-open 不遮蔽正常透传）", () => {
	it("config 字段透传展开：DEFAULTS 兜底缺失字段", () => {
		getEffectiveMock.mockReturnValue({ config: { enabled: false, batchChars: 1500 } });
		expect(loadConfig("/proj")).toEqual({ enabled: false, batchChars: 1500, includeSpecs: true, judgeModel: "" });
		expect(getEffectiveMock).toHaveBeenCalledWith(
			"memoryRouting",
			{ ...DEFAULTS },
			"/proj",
		);
	});
});
