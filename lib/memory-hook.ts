/**
 * Memory 注入 — before_agent_start hook 注册
 */

import * as fs from "node:fs";
import * as path from "node:path";
import type {
	BeforeAgentStartEvent,
	BeforeAgentStartEventResult,
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { resolveMemoryInjection } from "./memory-inject";
import { loadInjectionConfig, setInjectionConfig } from "./injection-config";
import { notifyWriteFailure } from "./settings-notify";

/**
 * 注册 before_agent_start hook：
 * 1. 注入 memory-prompt.md 说明文本
 * 2. 注入 L1/L2 MEMORY.md 索引内容
 */
export function registerMemoryHook(pi: ExtensionAPI): void {
	const memoryPromptPath = path.join(__dirname, "..", "memory-prompt.md");
	let memoryPrompt = "";
	try {
		if (fs.existsSync(memoryPromptPath)) {
			memoryPrompt = fs.readFileSync(memoryPromptPath, "utf-8").trim();
		}
	} catch {
		// 文件不存在或权限异常 → 跳过注入
		/* ignore */
	}

	if (!memoryPrompt) return;

	pi.on(
		"before_agent_start",
		async (
			event: BeforeAgentStartEvent,
			ctx: ExtensionContext,
		): Promise<BeforeAgentStartEventResult> => {
			// 注入开关热读（每 run 现读，跨会话即时生效）：off 时返回 {} = 本次 run 不改写提示词
			const enabled = loadInjectionConfig(ctx.cwd).enabled;
			if (enabled === false) return {};
			const cwd = event.systemPromptOptions?.cwd || process.cwd();
			const injection = resolveMemoryInjection(cwd);
			const parts = [memoryPrompt];
			if (injection) parts.push(injection);
			// 单通道：段注入写 sections.memory 键（core 自动包装 <memory> 标签），
			// 不读/不返回 systemPrompt（INV-12；sections 防御式补齐仅为健壮性，core 传入时恒存在）
			const opts = (event.systemPromptOptions ??= {} as BeforeAgentStartEvent["systemPromptOptions"]);
			const sections = (opts.sections ??= {});
			sections["memory"] = parts.join("\n\n");
			return {};
		},
	);

	pi.registerCommand("memory-inject", {
		description: "记忆索引注入开关（on | off | status）",
		handler: async (rawArgs: string, ctx: unknown) => {
			const notify = (text: string) =>
				(ctx as { ui?: { notify?: (t: string, l?: string) => void } }).ui?.notify?.(text, "info");
			const sub = rawArgs.trim();
			if (sub === "" || sub === "status") {
				const config = loadInjectionConfig(process.cwd()); // 热读：跨会话立即感知变更
				notify(`memoryInjection.enabled = ${config.enabled}\n用法：/memory-inject on | off | status`);
				return;
			}
			if (sub === "on" || sub === "off") {
				const enabled = sub === "on";
				const { config, errors } = setInjectionConfig({ enabled });
				if (errors.length > 0) {
					notifyWriteFailure(notify, "memoryInjection.enabled", errors, () => loadInjectionConfig(process.cwd()).enabled);
					return;
				}
				notify(
					`✅ memoryInjection.enabled = ${config.enabled}（已持久化 settings.json）\n下次请求将有一次提示词缓存重建。`,
				);
				return;
			}
			notify(`无效参数「${sub}」：on | off | status`);
		},
	});
}
