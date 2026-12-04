/**
 * 记忆写入工具共享基本面 — 四工具（memory_update / memory_edit / memory_delete /
 * memory_rename）共用的结果构造、层解析与冲突列表格式化。
 *
 * 单源收口（memory-write-guard 归档 smell 门 W1/W2/N2 清理批）：
 * - reject：拒绝结果构造，四工具逐字一致
 * - parseScope：层解析——显式 "L1" → L1，其余（缺省 / 非法）一律 L2
 * - formatConflictList：冲突候选列表 "  - name (reason)" 逐行，与 conflict-detect 同格式
 * - getCwd：工具 execute 回调 cwd 单源（D2，含 process.cwd() 空串兜底）
 *
 * 对 memory-update.ts 仅 type-only 导入，运行时无环。
 */
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { MemoryToolResult } from "./memory-update";

/** 记忆层：L1 全局 / L2 项目 */
export type MemoryScope = "L1" | "L2";

/** 统一拒绝结果构造（既有工具结果形状） */
export function reject(text: string): MemoryToolResult {
	return { content: [{ type: "text", text }], details: {} };
}

/** 层解析：显式 "L1" → L1，其余一律 L2（四工具同口径） */
export function parseScope(scope?: string): MemoryScope {
	return scope === "L1" ? "L1" : "L2";
}

/** 冲突候选列表格式化："  - name (reason)" 逐行 */
export function formatConflictList(
	conflicts: Array<{ name: string; reason: string }>,
): string {
	return conflicts.map((c) => `  - ${c.name} (${c.reason})`).join("\n");
}

/** 工具 execute 回调 cwd 单源（D2）：ExtensionContext.cwd 必填，空串时 process.cwd() 兜底（与改前 cast 取 cwd 并兜底的表达式逐字节等价） */
export function getCwd(ctx: ExtensionContext): string {
	return ctx.cwd || process.cwd();
}
