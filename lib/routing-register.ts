/**
 * routing 扩展接线：事件钩子（message_end/tool_execution_start/tool_result）+ 命令注册
 */
import { appendFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { contentBlocksOf } from "./msg-shapes";
import { MemoryRouter, loadConfig, setRoutingConfig } from "./routing";

const DUMP_PATH = join(homedir(), ".pi/agent/logs/memory-routing-events.jsonl");

/** 抓真实事件形态进 fixture（settings memoryRouting.dumpEvents=true 启用；长文本截 300 字防膨胀） */
function dumpEvent(hook: string, event: unknown): void {
	try {
		const msg = (event as { message?: { role?: string; content?: unknown } }).message;
		const m =
			msg == null
				? { noMessage: true }
				: { role: msg.role, content: typeof msg.content === "string" ? msg.content.slice(0, 300) : msg.content };
		appendFileSync(DUMP_PATH, JSON.stringify({ hook, message: m }) + "\n", "utf8");
	} catch {
		/* dump 失败静默 */
	}
}

export function registerRouting(pi: ExtensionAPI): void {
	const cfg = loadConfig(process.cwd());
	const router = new MemoryRouter(process.cwd(), cfg);
	const pendingTools = new Map<string, { toolName: string; args: unknown }>();

	pi.on("message_end", async (event: unknown, ctx: unknown) => {
		if (ctx) {
			router.setJudgeContext(ctx);
			// R33：恢复同 sid 的已读/已推状态（幂等；message_end[assistant] 必先于首次 tool_result）
			const sid = (ctx as { sessionManager?: { getSessionId?: () => string } }).sessionManager?.getSessionId?.();
			if (sid) router.bindSession(sid);
		}
		if (cfg.dumpEvents) dumpEvent("message_end", event);
		router.accumulate(event as { message?: { content?: unknown } });
		// 同步判定（对齐 shepherd 归因猜测模式）：settle 前完成；含 toolCall = 工具循环中间，注入由下一次循环请求自然 drain，不走 settle 链路
		const endOfTurn = !contentBlocksOf(event).some((b) => b?.type === "toolCall");
		await router.maybeTrigger(pi, { endOfTurn });
	});

	// settle-continue（ADR-025 组合拳）：消费时补发空消息保队列有货（防非法 continue）
	pi.on("agent_before_settle", async (_event: unknown, _ctx: unknown) => {
		if (router.consumePendingHint(pi)) return { continue: true };
		return {};
	});

	pi.on("tool_execution_start", (event: unknown) => {
		const { toolName, args, toolCallId } = event as { toolName?: string; args?: unknown; toolCallId?: string };
		if (toolName && toolCallId) pendingTools.set(toolCallId, { toolName, args });
	});

	pi.on("tool_result", (event: unknown) => {
		const { toolCallId, isError, result } = event as { toolCallId?: string; isError?: boolean; result?: unknown };
		const rec = toolCallId ? pendingTools.get(toolCallId) : undefined;
		if (!rec) return;
		pendingTools.delete(toolCallId!);
		router.observeToolResult(rec.toolName, rec.args, isError === true, result);
		router.readTracker.recordRead(rec.toolName ?? "", rec.args, isError === true);
		router.persistState();
	});

	pi.registerCommand("memory-routing", {
		handler: async (rawArgs: string, ctx: unknown) => {
			const notify = (text: string) => (ctx as { ui?: { notify?: (t: string, l?: string) => void } }).ui?.notify?.(text, "info");
			const sub = rawArgs.trim();
			if (sub === "" || sub === "status") {
				const c = loadConfig(process.cwd()); // 热读：显示全局层最新值（跨会话一致）
				router.setConfig(c);
				const d = router.diagnostics();
				notify(
					`memoryRouting: enabled=${c.enabled} batchChars=${c.batchChars} includeSpecs=${c.includeSpecs} ` +
						`已读=${d.readPaths} 已提示=${d.prompted}\n用法: /memory-routing [N|on|off]（N=字符阈值）`,
				);
				return;
			}
			if (sub === "on" || sub === "off") {
				const enabled = sub === "on";
				const { config: updated, errors } = setRoutingConfig({ enabled });
				if (errors.length > 0) {
					const c = loadConfig(process.cwd()); // 热读：写入未落盘，显示当前生效值（D8：不回填内存态）
					notify(
						`❌ memoryRouting.enabled 写入失败：${errors.map((e) => e.description).join("；")}\n当前生效值：memoryRouting.enabled = ${c.enabled}`,
					);
					return;
				}
				router.setConfig(updated);
				notify(`✅ memoryRouting.enabled = ${updated.enabled}（已持久化 settings.json）`);
				return;
			}
			const n = Number.parseInt(sub, 10);
			if (Number.isFinite(n) && n >= 200 && n <= 20000) {
				const { config: updated, errors } = setRoutingConfig({ batchChars: n });
				if (errors.length > 0) {
					const c = loadConfig(process.cwd()); // 热读：写入未落盘，显示当前生效值（D8：不回填内存态）
					notify(
						`❌ memoryRouting.batchChars 写入失败：${errors.map((e) => e.description).join("；")}\n当前生效值：memoryRouting.batchChars = ${c.batchChars}`,
					);
					return;
				}
				router.config = updated;
				notify(`✅ memoryRouting.batchChars = ${updated.batchChars}（已持久化 settings.json）`);
				return;
			}
			notify(`无效参数「${sub}」：N（200-20000 字符阈值）| on | off | status`);
		},
		description: "记忆路由：查看/设置字符阈值与开关",
	});
}
