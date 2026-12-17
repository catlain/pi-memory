/**
 * Memory Edit — 局部编辑记忆文件（oldText 唯一精确替换）
 *
 * 职责链：oldText 非空校验 → 文件名安全校验（`..`/分隔符/MEMORY.md，
 * memory-target.ts 共享基本面）→ 目标存在性校验 → oldText 唯一精确替换
 * （缺失 / 非唯一一律拒绝，不做模糊匹配）→ 落盘 → 冲突报告（非阻断）
 *
 * 不触发 rebuildIndex：文件名未变，索引不受影响（memory-write-guard D4）。
 * 落盘后跑 detectConflicts 作报告（非阻断——memory_update 为写前阻断；
 * edit 目标已落盘且文件名未变、冲突集与编辑前相同，报告用于向调用方
 * surfaced 既有冲突）。
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { detectConflicts, formatConflictReport } from "./conflict-detect";
import { parseFileName } from "./memory-parser";
import { resolveMemoryTarget } from "./memory-target";
import { parseScope, reject } from "./tool-shared";
import { resolveTargets, type MemoryToolResult } from "./memory-update";
import { isLockTimeoutError, lockTimeoutResult, withWriteToolLocks } from "./write-lock";

/** memory_edit 工具入参（parameters schema 对应） */
export interface MemoryEditParams {
	fileName: string;
	oldText: string;
	newText: string;
	scope?: "L1" | "L2";
}

export async function executeMemoryEdit(
	params: MemoryEditParams,
	cwd: string,
): Promise<MemoryToolResult> {
	const effectiveScope = parseScope(params.scope);

	// 1. oldText 非空校验
	if (params.oldText == null || params.oldText === "") {
		return reject("❌ oldText 不能为空（须为文件中已存在的精确文本，不做模糊匹配）。");
	}

	// 2. 文件名安全校验（`..` / 路径分隔符 / MEMORY.md 排除）
	const target = resolveMemoryTarget(params.fileName);
	if (target.error != null) return reject(target.error);

	// 3. 目标解析（纯路径计算，spec 背书的锁外目标解析入口；索引文件已在基本面排除）
	const { targetDir, indexPath } = resolveTargets(effectiveScope, cwd);
	const targetPath = path.join(targetDir, target.fileName);

	// 「目标不存在」拒绝回执单源：锁内存在性校验与锁外目录预判共用同一构造（不复制文案）
	const targetMissing = () =>
		reject(`❌ 目标不存在: ${target.fileName}（${effectiveScope}）。新建记忆请用 memory_update。`);

	// 锁载体可构造性预判（design D3 实施期增补；先于取锁，且不建目录）：目标所在目录
	// 不存在时锁载体 `${targetPath}.lock` 的非递归 mkdir 必抛 ENOENT（不走重试、
	// 不转超时文案）——取锁前预判并以既有「目标不存在」语义回执（与锁内拒绝同一构造）
	if (!fs.existsSync(path.dirname(targetPath))) return targetMissing();

	// 写锁临界区（design D3）：存在性校验 / 唯一性比对 / 替换 / 落盘 / 冲突报告全在锁内，
	// 以锁内盘面为准——校验通过后等锁期间盘面可能已变；同步临界区不得含 await（design D3 v3）
	try {
		return withWriteToolLocks([targetPath], indexPath, () => {
			// 4. 存在性校验（锁内盘面为准）
			if (!fs.existsSync(targetPath)) return targetMissing();

			// 5. oldText 唯一精确替换（缺失 / 非唯一一律拒绝，不做模糊匹配）
			const content = fs.readFileSync(targetPath, "utf-8");
			const occurrences = content.split(params.oldText).length - 1;
			if (occurrences === 0) {
				return reject(
					`❌ oldText 在 ${target.fileName} 中未找到（须为文件中已存在的精确文本，不做模糊匹配）。请先 read 核对原文，或改用 memory_update 全量重写。`,
				);
			}
			if (occurrences > 1) {
				return reject(
					`❌ oldText 非唯一（在 ${target.fileName} 中出现 ${occurrences} 处，须唯一精确命中）。请扩大引用片段确保唯一，或改用 memory_update 全量重写。`,
				);
			}

			// 6. 替换落盘（occurrences === 1，替换计数恒为 1）
			// 函数式替换：替换串为字符串时 JS 会把 $$ / $& / $` / $' 当替换记号解释（$' = 匹配位置之后的
			// 全部文本），newText 含这类字面量（如 bash 的 $'\r'）会静默写坏文件；函数返回值不做记号解释。
			const updated = content.replace(params.oldText, () => params.newText);
			fs.writeFileSync(targetPath, updated, "utf-8");

			const lines = updated.split("\n").length;

			// 7. 冲突报告（非阻断——文件名未变，冲突集与编辑前相同）
			const conflicts = detectConflicts(
				targetDir,
				target.fileName,
				parseFileName(target.fileName),
			);
			const text =
				`✅ 已编辑记忆: ${target.fileName} (替换 1 处, 共 ${lines} 行, ${effectiveScope})` +
				formatConflictReport(conflicts);

			return { content: [{ type: "text", text }], details: {} };
		});
	} catch (err) {
		// 拿锁超时 → fail-closed 错误回执（design D4）；非超时错误原样上抛
		if (isLockTimeoutError(err)) return lockTimeoutResult(target.fileName);
		throw err;
	}
}
