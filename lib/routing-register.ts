/**
 * routing 扩展接线：事件钩子（message_end/tool_execution_start/tool_result）+ 命令注册
 */
import { appendFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { contentBlocksOf, roleOf, userTextsOf } from "./msg-shapes";
import { MemoryRouter, loadConfig, setRoutingConfig } from "./routing";
import { notifyWriteFailure } from "./settings-notify";

const DUMP_PATH = join(homedir(), ".pi/agent/logs/memory-routing-events.jsonl");

/** 用户输入 FIFO 上限：防无人消费膨胀，超限丢最旧（input 事件积累于 pendingUserInputs） */
const INPUT_FIFO_CAP = 8;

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

/**
 * D4：message_end 的 sessionManager 形状断言收口为窄化 helper（cast 集中单源，调用点零 cast）。
 * 运行时行为与改前 `(ctx as {…}).sessionManager?.getSessionId?.()` 逐字节等价。
 */
function sessionSidOf(ctx: unknown): string | undefined {
	if (typeof ctx !== "object" || ctx === null) return undefined;
	return (ctx as { sessionManager?: { getSessionId?: () => string } }).sessionManager?.getSessionId?.();
}

/**
 * R1 原文选取的比较基准（design D1）：消息正文经 userTextsOf 提取并滤去空白后的 text 块
 * 恰为一个且全等于记录原文才算「一致」；多 text 块（现网 input 路径不产生）视为不一致。
 * 比较两侧 trim：空白差异不致误判为不一致（一致则入正文，行为不变面更保守）。
 */
function inputTextMatchesBody(recText: string, event: unknown): boolean {
	const texts = userTextsOf(event)
		.map((t) => t.trim())
		.filter((t) => t !== "");
	return texts.length === 1 && texts[0] === recText.trim();
}

export function registerRouting(pi: ExtensionAPI): void {
	const cfg = loadConfig(process.cwd());
	const router = new MemoryRouter(process.cwd(), cfg);
	const pendingTools = new Map<string, { toolName: string; args: unknown }>();
	// 用户输入 FIFO（与 pendingTools 同生命周期：registerRouting 闭包内）：input 事件记 { source, text }，message_end[user] 按队首配对
	const pendingUserInputs: Array<{ source?: string; text?: string }> = [];

	// 用户输入来源记录（input 是来源唯一权威；source 供真人源判别，text 供 R1 原文选取比对，配对本身只依赖时序）
	pi.on("input", async (event: unknown, _ctx: unknown) => {
		// R2 子代理会话级排除（design D2）：桥接锚存在 = 本进程为 spawn 派发的子代理，input 直接短路不记录；
		// 后续该会话全部 user 消息因无配对记录归未知态（既有机制）不入池。锚仅存在于子代理进程（宿主不读不干扰），普通会话行为完全不变。
		if (process.env.PI_SUBAGENT_RUN_ID || process.env.PI_SUBAGENT_CHILD_AGENT) return;
		const rec = event as { source?: string; text?: string } | undefined;
		pendingUserInputs.push({ source: rec?.source, text: rec?.text });
		if (pendingUserInputs.length > INPUT_FIFO_CAP) pendingUserInputs.shift(); // 防无人消费膨胀，超限丢最旧
	});

	pi.on("message_end", async (event: unknown, ctx: unknown) => {
		if (ctx) {
			router.setJudgeContext(ctx);
			// R33：恢复同 sid 的已读/已推状态（幂等；message_end[assistant] 必先于首次 tool_result）
			const sid = sessionSidOf(ctx);
			if (sid) router.bindSession(sid);
		}
		if (cfg.dumpEvents) dumpEvent("message_end", event);
		if (roleOf(event) === "user") {
			// 来源判别：input 队首配对，interactive/rpc 归真人放行入池（pool 内部分流为 [user] 行）；extension（slash 命令展开等注入）与未知态（直塞/回放，无 input 记录）不入池；无报错
			const rec = pendingUserInputs.shift();
			if (rec && (rec.source === "interactive" || rec.source === "rpc")) {
				// R1 原文选取（design D1）：配对确认真人源后，记录为命令形态（以 / 开头）且与消息正文不一致时，
				// 入池文本取记录原文（合成事件走既有 router.accumulate，池按 message.role 分流，不新增 router/pool 方法）；
				// 否则入池正文（行为不变）。比较基准见 inputTextMatchesBody。
				const recText = rec.text;
				if (typeof recText === "string" && recText.startsWith("/") && !inputTextMatchesBody(recText, event)) {
					router.accumulate({ message: { role: "user", content: recText } });
				} else {
					router.accumulate(event as { message?: { content?: unknown } });
				}
			}
			return; // D5：user 消息只 accumulate 不触发（触发链不动，maybeTrigger 仍只在 assistant 消息上执行）
		}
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
		handler: async (rawArgs, ctx) => {
			const notify = (text: string) => ctx.ui.notify(text, "info");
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
					notifyWriteFailure(notify, "memoryRouting.enabled", errors, () => loadConfig(process.cwd()).enabled);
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
					notifyWriteFailure(notify, "memoryRouting.batchChars", errors, () => loadConfig(process.cwd()).batchChars);
					return;
				}
				router.setConfig(updated); // 与 on/off 分支同通道（W4：统一走 setConfig 防御浅拷贝，不再裸赋值字段）
				notify(`✅ memoryRouting.batchChars = ${updated.batchChars}（已持久化 settings.json）`);
				return;
			}
			notify(`无效参数「${sub}」：N（200-20000 字符阈值）| on | off | status`);
		},
		description: "记忆路由：查看/设置字符阈值与开关",
	});
}
