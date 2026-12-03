/**
 * Memory Delete — 删除记忆文件并同步 MEMORY.md 索引
 *
 * 职责链：文件名安全校验（memory-target.ts 共享基本面：`..`/分隔符/MEMORY.md）
 *   → 目标存在性校验 → 删除 → rebuildIndex 同步（「索引===磁盘」由全量覆盖写保证）
 *
 * 不跑 detectConflicts：删除只减不增冲突面（memory-write-guard D4）。
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { resolveMemoryTarget } from "./memory-target";
import {
	countMemoryFiles,
	resolveTargets,
	type MemoryToolResult,
} from "./memory-update";
import { parseScope, reject } from "./tool-shared";
import { rebuildIndex } from "./writer";

/** memory_delete 工具入参（parameters schema 对应） */
export interface MemoryDeleteParams {
	fileName: string;
	scope?: "L1" | "L2";
}

export async function executeMemoryDelete(
	params: MemoryDeleteParams,
	cwd: string,
): Promise<MemoryToolResult> {
	const effectiveScope = parseScope(params.scope);

	// 1. 文件名安全校验（`..` / 路径分隔符 / MEMORY.md 排除）
	const target = resolveMemoryTarget(params.fileName);
	if (target.error != null) return reject(target.error);

	// 2. 目标解析 + 存在性校验
	const { targetDir, indexPath } = resolveTargets(effectiveScope, cwd);
	const targetPath = path.join(targetDir, target.fileName);
	if (!fs.existsSync(targetPath)) {
		return reject(
			`❌ 目标不存在: ${target.fileName}（${effectiveScope}，无需删除）`,
		);
	}

	// 3. 删除（行数取删除前内容，对齐既有消息「(N 行)」风格）
	const lines = fs.readFileSync(targetPath, "utf-8").split("\n").length;
	fs.unlinkSync(targetPath);

	// 4. rebuildIndex 同步（删除即改冲突面所在目录清单，「索引===磁盘」覆盖写）
	rebuildIndex(targetDir, indexPath, effectiveScope);
	const remaining = countMemoryFiles(targetDir);

	const text =
		`✅ 已删除记忆: ${target.fileName} (共 ${lines} 行, ${effectiveScope})\n` +
		`✅ MEMORY.md 索引已同步 (剩余 ${remaining} 个记忆文件)`;
	return { content: [{ type: "text", text }], details: {} };
}
