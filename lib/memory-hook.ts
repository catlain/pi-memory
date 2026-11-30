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
			return {
				systemPrompt: `${event.systemPrompt}\n\n${parts.join("\n\n")}`,
			};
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
					const current = loadInjectionConfig(process.cwd()); // 热读：写入未生效，显示当前值
					notify(
						`❌ memoryInjection.enabled 写入失败：${errors.map((e) => e.description).join("；")}\n当前生效值：memoryInjection.enabled = ${current.enabled}`,
					);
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
