/**
 * routing 扩展接线：事件钩子（turn_end 触发链 / agent_before_settle 消费 / readTracker 对账）+ 命令注册。
 * 触发链（design D6）：判定输入唯一来源 = getBranch() 游标段条目整形，turn_end 时取批判定，不再维护事件喂入的池状态。
 * registerRouting 只留注册编排；触发链 / settle 消费 / 对账接线 / 命令注册各为命名函数（memory-routing-user-signal#2），
 * 命令注册单元在 routing-commands.ts（依赖方向 register → commands 单向）。
 */
import { appendFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, SessionEntry } from "@earendil-works/pi-coding-agent";
import { HARD_CAP, shapeEntries } from "./entry-shaping";
import { branchOf, registerMemoryRoutingCommand } from "./routing-commands";
import { MemoryRouter, loadConfig, setRoutingConfig } from "./routing";
import type { RoutingConfig } from "./routing-config";
import { cursorOf, cursorSegment } from "./routing-state";
import { notifyWriteFailure } from "./settings-notify";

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

/**
 * D4：边界事件的 sessionManager 形状断言收口为窄化 helper（cast 集中单源，调用点零 cast）。
 * 运行时行为与改前 `(ctx as {…}).sessionManager?.getSessionId?.()` 逐字节等价。
 */
function sessionSidOf(ctx: unknown): string | undefined {
	if (typeof ctx !== "object" || ctx === null) return undefined;
	return (ctx as { sessionManager?: { getSessionId?: () => string } }).sessionManager?.getSessionId?.();
}

/** turn_end 触发链（design D6）：① 通用接线 → ② 热读 gate → ③ 游标段整形计量 → ④ 判定 + 游标推进 */
async function handleTurnEnd(
	pi: ExtensionAPI,
	router: MemoryRouter,
	cfg: RoutingConfig,
	event: unknown,
	ctx: unknown,
): Promise<void> {
	// ① 通用接线（自原 message_end handler 迁此）：先于判定与 persistState——
	//    judge 通道 + session 状态（已读/已推/游标）恢复；漏接即 judge 静默全败 + 持久化 no-op
	const sid = sessionSidOf(ctx);
	if (ctx) {
		router.setJudgeContext(ctx);
		if (sid) router.bindSession(sid);
	}
	// dumpEvents 诊断通道随触发点迁移（原 message_end dump 点随 handler 删除，诊断面不删）
	if (cfg.dumpEvents) dumpEvent("turn_end", event);
	// ② 配置热读 + enabled=false 入口早退：不读条目、不整形、不判定，游标不动（design D5）
	const hot = loadConfig(process.cwd());
	if (!hot.enabled) return;
	if (!sid) return;
	// ③ 读游标段：getBranch() 全链 → 游标切片（id 不在链上按 ts 回退，design D3）→ 整形计量（design D4）
	const branch = branchOf(ctx);
	if (!branch || branch.length === 0) return;
	const seg = cursorSegment(branch, router.currentCursor ?? undefined);
	const batch = windowBatch(seg, hot.batchChars);
	if (!batch) return;
	// ④ endOfTurn 仅 gate 待注入计数：无工具结果=回合末（命中置计数走 settle-continue）；
	//    有工具结果=工具循环中间（命中 emit hint 不置计数，注入由下一循环请求自然 drain）
	const trs = (event as { toolResults?: unknown[] } | null | undefined)?.toolResults;
	const endOfTurn = !Array.isArray(trs) || trs.length === 0;
	await router.maybeTrigger(pi, batch, { endOfTurn });
	// 判定后游标推进到本段末条目（fail-open 异常亦推进不重试同段；maybeTrigger 内部吞错，design D4）
	router.setCursor(cursorOf(seg[seg.length - 1]));
	router.persistState();
}

/** 游标段 → 判定批（design D4）：条目级超窗（>HARD_CAP 自尾保留最长条目段）→ 行级兜底（单条目仍超限按行自尾保留）→ 未达 batchChars 返回 null（不判不推游标，下回合继续累计） */
function windowBatch(seg: SessionEntry[], batchChars: number): { lines: string[]; chars: number } | null {
	let lines = shapeEntries(seg);
	let chars = lines.reduce((n, l) => n + l.length, 0);
	if (chars > HARD_CAP) {
		// 条目级超窗：从最近条目向前保留 ≤HARD_CAP 的最长条目段，窗口外（更早）条目视为已判丢弃
		const start = tailWindowIndex(seg, HARD_CAP, (e) => shapeEntries([e]).reduce((n, l) => n + l.length, 0));
		lines = shapeEntries(seg.slice(start));
		chars = lines.reduce((n, l) => n + l.length, 0);
		// 单条目整形仍超限（D4 约束句「保留不超过 HARD_CAP 的最长行段」补全）：按行自尾向前保留，
		// 对齐原信号池「超限只留最近行」语义；窗口段整段消费，行丢弃同属已判丢弃
		if (chars > HARD_CAP) {
			const lineStart = tailWindowIndex(lines, HARD_CAP, (l) => l.length);
			lines = lines.slice(lineStart);
			chars = lines.reduce((n, l) => n + l.length, 0);
		}
	}
	return chars < batchChars ? null : { lines, chars };
}

/** 自尾向前累计保留 ≤cap 的最长切片起点（至少保留最后一项——超限项单独成窗时宁可整段进判定） */
function tailWindowIndex<T>(items: T[], cap: number, sizeOf: (item: T) => number): number {
	let start = items.length;
	let acc = 0;
	for (let i = items.length - 1; i >= 0; i--) {
		const c = sizeOf(items[i]);
		if (acc + c > cap && start < items.length) break;
		acc += c;
		start = i;
	}
	return start;
}

/** settle-continue 消费（design D6）：pendingHintCount>0 时补发空消息保队列有货并 continue（ADR-025 组合拳，防非法 continue） */
async function handleBeforeSettle(pi: ExtensionAPI, router: MemoryRouter) {
	return router.consumePendingHint(pi) ? { continue: true } : {};
}

/** tool_execution_start 记账：名称 + 参数暂存（键 = toolCallId），等 tool_result 对账（design D6 readTracker 接线） */
function recordToolStart(pendingTools: Map<string, { toolName: string; args: unknown }>, event: unknown): void {
	const { toolName, args, toolCallId } = event as { toolName?: string; args?: unknown; toolCallId?: string };
	if (toolName && toolCallId) pendingTools.set(toolCallId, { toolName, args });
}

/** tool_result 对账（refinement#1：toolName 来自 start 记账必有值，无 `?? ""` 死分支）；isError 不记已读的对账语义不动 */
function reconcileToolResult(
	router: MemoryRouter,
	pendingTools: Map<string, { toolName: string; args: unknown }>,
	event: unknown,
): void {
	const { toolCallId, isError } = event as { toolCallId?: string; isError?: boolean };
	const rec = toolCallId ? pendingTools.get(toolCallId) : undefined;
	if (!rec) return;
	pendingTools.delete(toolCallId!);
	router.readTracker.recordRead(rec.toolName, rec.args, isError === true);
	router.persistState();
}

/** 注册编排（design D6）：只建 router 与共享态、挂四个事件钩子 + 命令，职责体在各命名函数 */
export function registerRouting(pi: ExtensionAPI): void {
	const cfg = loadConfig(process.cwd());
	const router = new MemoryRouter(process.cwd(), cfg);
	const pendingTools = new Map<string, { toolName: string; args: unknown }>();
	// ── turn_end 触发链：每回合均执行，游标段整形取批判定 ──
	pi.on("turn_end", (event: unknown, ctx: unknown) => handleTurnEnd(pi, router, cfg, event, ctx));
	// settle-continue（ADR-025 组合拳）：消费时补发空消息保队列有货（防非法 continue）
	pi.on("agent_before_settle", (_event: unknown, _ctx: unknown) => handleBeforeSettle(pi, router));
	// readTracker 对账接线：start 记账 + result 对账（isError 不记已读）
	pi.on("tool_execution_start", (event: unknown) => recordToolStart(pendingTools, event));
	pi.on("tool_result", (event: unknown) => reconcileToolResult(router, pendingTools, event));
	registerMemoryRoutingCommand(pi, router);
}
