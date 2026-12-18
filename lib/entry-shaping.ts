/**
 * 条目整形器：持久化会话条目（SessionEntry 十一型联合）→ 判定信号行[]。
 *
 * 判定输入单源化（design D6/D7）：唯一来源 = getBranch() 游标段条目，触发时整形，
 * 不再维护事件喂入的池状态。无状态纯函数，不触 LLM、不推进游标（消费方职责）。
 *
 * 注：`lib/signal-pool.ts` 已随 1.2 拆除，本模块为复制迁入口径——
 * summarizeToolCall / LINE_CAP / HARD_CAP 与原实现逐字同源，非共享引用。
 */
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { contentBlocksOf, roleOf, textsOfContent, userTextsOf } from "./msg-shapes";

/** 单信号行截断 */
export const LINE_CAP = 2000;
/** 整形窗口硬上限：整形后总字符超限时取最近段（design D4，窗口截取由消费方执行） */
export const HARD_CAP = 6000;

/** 报错摘要头部长度（`[tool✗]` 行只留特征码区，自现行 observeToolResult 口径迁入） */
const ERROR_HEAD_CAP = 200;

/** 工具调用摘要：名称 + 关键参数（命令 / 路径 / 模式名等），截 300 字（自 signal-pool 迁入） */
export function summarizeToolCall(name: string, args: unknown): string {
	const a = (args ?? {}) as Record<string, unknown>;
	const key = ["command", "path", "pattern", "query", "symbol_name", "file_path", "name", "action"].find((k) => typeof a[k] === "string" && (a[k] as string).length > 0);
	const detail = key ? `${key}=${String(a[key]).slice(0, 300)}` : JSON.stringify(a).slice(0, 200);
	return `${name}: ${detail}`;
}

/** 子代理桥接锚：任一存在 = 本进程为 spawn 派发的子代理会话（design Goals「子代理会话保持」） */
export function isSubagentContext(): boolean {
	return Boolean(process.env.PI_SUBAGENT_RUN_ID || process.env.PI_SUBAGENT_CHILD_AGENT);
}

/** 单条条目 → 信号行[]；形态外条目 / 非信号块一律静默零行 */
function shapeEntry(entry: SessionEntry): string[] {
	switch (entry.type) {
		case "message": {
			const role = roleOf(entry);
			if (role === "user") {
				if (isSubagentContext()) return []; // 子代理任务书 user 条目不入批，其余类型条目照常
				return userTextsOf(entry)
					.filter((t) => t.trim())
					.map((t) => `[user] ${t.slice(0, LINE_CAP)}`);
			}
			if (role === "assistant") {
				const lines: string[] = [];
				for (const b of contentBlocksOf(entry) as Array<Record<string, unknown>>) {
					if (b.type === "text" && typeof b.text === "string" && b.text.trim()) {
						lines.push(`[叙述] ${b.text.slice(0, LINE_CAP)}`);
					} else if (b.type === "toolCall" && typeof b.name === "string") {
						lines.push(`[tool] ${summarizeToolCall(b.name, b.arguments).slice(0, LINE_CAP)}`);
					}
					// thinking 块丢弃
				}
				return lines;
			}
			if (role === "toolResult") {
				const m = (entry as { message?: { isError?: unknown; toolName?: unknown; content?: unknown } }).message ?? {};
				if (m.isError !== true) return []; // 成功结果体积大信号弱不入（现行 observeToolResult 语义）
				const name = typeof m.toolName === "string" && m.toolName ? m.toolName : "unknown";
				const errText = textsOfContent(m.content).join("\n");
				return [`[tool✗] ${name} → ${errText.slice(0, ERROR_HEAD_CAP)}`];
			}
			return []; // custom / system 等其他 role 的 message 条目丢弃
		}
		case "custom_message":
			// content 原文整形：string 整条 / 数组逐 text 块 / image 跳过 / 全空白零行（design D7 矩阵）
			return textsOfContent(entry.content)
				.filter((t) => t.trim())
				.map((t) => t.slice(0, LINE_CAP));
		default:
			// 其余九类（thinking_level_change / model_change / usage / compaction /
			// branch_summary / custom / context_edit / label / session_info）丢弃
			return [];
	}
}

/** 整形一批条目：按条目顺序拼接信号行；提取失败静默返回空（对齐现行信号提取失败语义） */
export function shapeEntries(entries: SessionEntry[]): string[] {
	try {
		return entries.flatMap(shapeEntry);
	} catch {
		return [];
	}
}
