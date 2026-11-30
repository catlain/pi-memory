/**
 * memory-hook.ts 测试 — before_agent_start hook 注册 + /memory-inject 命令注册 + 注入开关分支
 *
 * mock 面说明：vi.mock("node:fs") 会同时拦截 shared-utils 内部的 readFileSync——
 * loadInjectionConfig → getEffectiveConfig 走真实现将依赖 fs mock 的返回形状且环境
 * 耦合真全局 settings.json，故 shared-utils 整体替换为受控 getEffectiveConfig（按
 * settingsStore 的 section 取值），注入配置读取不碰 fs。
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

// ── Mock node:fs + @pi-atelier/shared-utils ───────────────

const { mockExistsSync, mockReadFileSync, getEffectiveMock, settingsStore } = vi.hoisted(() => ({
	mockExistsSync: vi.fn(),
	mockReadFileSync: vi.fn(),
	getEffectiveMock: vi.fn(),
	// 模拟全局 settings.json 按 section 存储；getEffectiveConfig(section) 按段取存储值
	settingsStore: { memoryInjection: { enabled: true } as Record<string, unknown> },
}));

vi.mock("node:fs", () => ({
	existsSync: mockExistsSync,
	readFileSync: mockReadFileSync,
	// 需要提供这些让 path 模块正常工作
	exists: vi.fn(),
	lstatSync: vi.fn(),
	realpathSync: vi.fn(),
}));

vi.mock("@pi-atelier/shared-utils", () => ({
	getEffectiveConfig: getEffectiveMock,
	patchSettingsSectionWithBackup: vi.fn(),
	SETTINGS_PATH: "/mock/global/settings.json",
}));

// ── 测试 ──────────────────────────────────────────────────

/** pi stub：registerMemoryHook 需要 on（hook 注册）+ registerCommand（/memory-inject） */
function piStub(on: ReturnType<typeof vi.fn>) {
	return { on, registerCommand: vi.fn() } as any;
}

/** ExtensionContext 最小形态：handler 内 loadInjectionConfig(ctx.cwd) 每 run 热读（D3） */
const ctx = { cwd: "/proj" };

/** fs mock 样板：prompt/memory 传 null 表示该文件不存在 */
function mockMemoryFiles(prompt: string | null, memory: string | null) {
	mockExistsSync.mockImplementation(
		(p: string) =>
			(prompt !== null && p.includes("memory-prompt.md")) ||
			(memory !== null && p.includes("MEMORY.md")),
	);
	mockReadFileSync.mockImplementation((p: string) => {
		if (prompt !== null && p.includes("memory-prompt.md")) return prompt;
		if (memory !== null && p.includes("MEMORY.md")) return memory;
		return "";
	});
}

/** 在 pi stub 上注册 registerMemoryHook，返回 on 供断言 */
async function registerOnPi(): Promise<ReturnType<typeof vi.fn>> {
	const on = vi.fn();
	const mod = await import("../lib/memory-hook");
	mod.registerMemoryHook(piStub(on));
	return on;
}

/** 注册 + 以默认 event 触发 handler，返回结果（仅注册成功的用例使用） */
async function runRegistered(systemPrompt: string): Promise<any> {
	const on = await registerOnPi();
	const handler = on.mock.calls[0][1] as (event: any, ctx: any) => Promise<unknown>;
	return handler({ systemPrompt, systemPromptOptions: { cwd: "/tmp" } }, ctx);
}

describe("registerMemoryHook", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		Object.assign(settingsStore, { memoryInjection: { enabled: true } });
		// 默认实现：getEffectiveConfig(section) 按 section 取 settingsStore 存储值
		getEffectiveMock.mockImplementation((section: string) => ({
			config: { ...((settingsStore as Record<string, Record<string, unknown>>)[section] ?? {}) },
		}));
	});

	it("memory-prompt.md 存在时注册 before_agent_start hook", async () => {
		mockExistsSync.mockReturnValue(true);
		mockReadFileSync.mockReturnValue("# Memory\n\n你有基于文件的持久记忆。");

		const on = await registerOnPi();

		expect(on).toHaveBeenCalledTimes(1);
		expect(on).toHaveBeenCalledWith("before_agent_start", expect.any(Function));
	});

	it.each([
		["不存在", false, ""],
		["为空", true, ""],
		["只含空白", true, "   \n  "],
	])("memory-prompt.md %s 时不注册 hook", async (_name, exists, content) => {
		mockExistsSync.mockReturnValue(exists);
		mockReadFileSync.mockReturnValue(content); // trim 后为空的形态

		const on = await registerOnPi();

		expect(on).not.toHaveBeenCalled();
	});

	it.each([
		["existsSync", "permission denied"],
		["readFileSync", "read error"],
	])("%s 抛异常时静默跳过", async (fnName, msg) => {
		const impl = () => {
			throw new Error(msg);
		};
		if (fnName === "existsSync") {
			mockExistsSync.mockImplementation(impl);
		} else {
			mockExistsSync.mockReturnValue(true);
			mockReadFileSync.mockImplementation(impl);
		}

		const on = await registerOnPi();

		expect(on).not.toHaveBeenCalled();
	});

	it("注册的 handler 正确拼接 systemPrompt", async () => {
		mockMemoryFiles("# Memory\n\n记忆说明文本。", null);
		const result = await runRegistered("原始 system prompt");
		expect(result.systemPrompt).toContain("原始 system prompt");
		expect(result.systemPrompt).toContain("# Memory");
		expect(result.systemPrompt).toContain("\n\n");
	});

	it("handler 使用 event.systemPromptOptions.cwd", async () => {
		mockMemoryFiles("# Memory\n\n记忆说明。", null);
		const on = await registerOnPi();
		const handler = on.mock.calls[0][1] as (event: any, ctx: any) => Promise<unknown>;
		const result = (await handler(
			{ systemPrompt: "prompt", systemPromptOptions: { cwd: "/custom/path" } },
			ctx,
		)) as any;
		expect(result.systemPrompt).toBeTruthy();
	});

	it("handler 在 systemPromptOptions 为空时用 process.cwd()", async () => {
		mockMemoryFiles("# Memory\n\n记忆说明。", null);
		const on = await registerOnPi();
		const handler = on.mock.calls[0][1] as (event: any, ctx: any) => Promise<unknown>;
		const result = (await handler(
			{ systemPrompt: "prompt", systemPromptOptions: {} as any },
			ctx,
		)) as any;
		expect(result.systemPrompt).toBeTruthy();
	});

	it("handler 在有记忆注入时正确拼接", async () => {
		// memory-prompt.md 和 MEMORY.md（L1/L2）都存在
		mockMemoryFiles("# Memory\n说明", "# 记忆索引\n内容");
		const result = await runRegistered("base");
		expect(result.systemPrompt).toContain("base");
		expect(result.systemPrompt).toContain("# Memory");
		expect(result.systemPrompt).toContain("# 记忆索引");
	});

	it("memoryInjection.enabled=false（off）时 handler 返回严格 {}，不含 systemPrompt 键", async () => {
		// off 早退在 resolveMemoryInjection 之前：即使记忆文件可读也整段不注入（D4）
		mockMemoryFiles("# Memory\n\n记忆说明文本。", "# 记忆索引\n内容");
		(settingsStore as any).memoryInjection = { enabled: false };
		const result = await runRegistered("base");
		expect(result).toEqual({});
		expect("systemPrompt" in (result as object)).toBe(false);
	});

	it("memoryInjection.enabled=true（on）时返回以 event.systemPrompt 开头且含记忆段的 systemPrompt", async () => {
		mockMemoryFiles("# Memory\n说明", "# 记忆索引\n内容");
		const result = await runRegistered("base");
		expect(result.systemPrompt.startsWith("base")).toBe(true);
		expect(result.systemPrompt).toContain("# Memory");
		expect(result.systemPrompt).toContain("# 记忆索引");
	});

	it("配置读取抛异常时 fail-open：照常注入（D6 第①层 try/catch 兜底）", async () => {
		mockMemoryFiles("# Memory\n说明", "# 记忆索引\n内容");
		// settings.json 非法 JSON：getEffectiveConfig sources 段无容错整体抛（shared-utils 唯一无容错点）
		getEffectiveMock.mockImplementationOnce(() => {
			throw new SyntaxError("Unexpected token i in JSON");
		});
		const result = await runRegistered("base");
		expect(result.systemPrompt.startsWith("base")).toBe(true);
		expect(result.systemPrompt).toContain("# 记忆索引");
	});
});
