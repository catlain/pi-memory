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
import { isLockTimeoutError, lockTimeoutResult, withWriteToolLocks } from "./write-lock";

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

	// 2. 目标解析（纯路径计算，spec 背书的锁外目标解析入口）
	const { targetDir, indexPath } = resolveTargets(effectiveScope, cwd);
	const targetPath = path.join(targetDir, target.fileName);

	// 「目标不存在」拒绝回执单源：锁内存在性校验与锁外目录预判共用同一构造（不复制文案）
	const targetMissing = () =>
		reject(`❌ 目标不存在: ${target.fileName}（${effectiveScope}，无需删除）`);

	// 锁载体可构造性预判（design D3 实施期增补；先于取锁，且不建目录）：目标所在目录
	// 不存在时锁载体 `${targetPath}.lock` 的非递归 mkdir 必抛 ENOENT（不走重试、
	// 不转超时文案）——取锁前预判并以既有「目标不存在」语义回执（与锁内拒绝同一构造）
	if (!fs.existsSync(path.dirname(targetPath))) return targetMissing();

	// 写锁临界区（design D3）：存在性校验 / 删除 / rebuildIndex 全在锁内，以锁内盘面为准；
	// 同步临界区不得含 await（design D3 v3）
	try {
		return withWriteToolLocks([targetPath], indexPath, () => {
			// 3. 存在性校验（锁内盘面为准）
			if (!fs.existsSync(targetPath)) return targetMissing();

			// 4. 删除（行数取删除前内容，对齐既有消息「(N 行)」风格）
			const lines = fs.readFileSync(targetPath, "utf-8").split("\n").length;
			fs.unlinkSync(targetPath);

			// 5. rebuildIndex 同步（删除即改冲突面所在目录清单，「索引===磁盘」覆盖写；
			// 裸调用——锁由 withWriteToolLocks 持有，writer 无锁，
			// design D3 v3 不可重入约束；writer 无锁见 D2 v3）
			rebuildIndex(targetDir, indexPath, effectiveScope);
			const remaining = countMemoryFiles(targetDir);

			const text =
				`✅ 已删除记忆: ${target.fileName} (共 ${lines} 行, ${effectiveScope})\n` +
				`✅ MEMORY.md 索引已同步 (剩余 ${remaining} 个记忆文件)`;
			return { content: [{ type: "text", text }], details: {} };
		});
	} catch (err) {
		// 拿锁超时 → fail-closed 错误回执（design D4）；非超时错误原样上抛
		if (isLockTimeoutError(err)) return lockTimeoutResult(target.fileName);
		throw err;
	}
}
