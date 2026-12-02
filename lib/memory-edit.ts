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
import { resolveTargets, type MemoryToolResult } from "./memory-update";

/** memory_edit 工具入参（parameters schema 对应） */
export interface MemoryEditParams {
	fileName: string;
	oldText: string;
	newText: string;
	scope?: "L1" | "L2";
}

/** 统一拒绝结果构造（对齐 memory-update.ts 既有 reject 模式） */
function reject(text: string): MemoryToolResult {
	return { content: [{ type: "text", text }], details: {} };
}

export async function executeMemoryEdit(
	params: MemoryEditParams,
	cwd: string,
): Promise<MemoryToolResult> {
	const effectiveScope: "L1" | "L2" = params.scope === "L1" ? "L1" : "L2";

	// 1. oldText 非空校验
	if (params.oldText == null || params.oldText === "") {
		return reject("❌ oldText 不能为空（须为文件中已存在的精确文本，不做模糊匹配）。");
	}

	// 2. 文件名安全校验（`..` / 路径分隔符 / MEMORY.md 排除）
	const target = resolveMemoryTarget(params.fileName);
	if (target.error != null) return reject(target.error);

	// 3. 目标解析 + 存在性校验（索引文件已在基本面排除）
	const { targetDir } = resolveTargets(effectiveScope, cwd);
	const targetPath = path.join(targetDir, target.fileName);
	if (!fs.existsSync(targetPath)) {
		return reject(
			`❌ 目标不存在: ${target.fileName}（${effectiveScope}）。新建记忆请用 memory_update。`,
		);
	}

	// 4. oldText 唯一精确替换（缺失 / 非唯一一律拒绝，不做模糊匹配）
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

	// 5. 替换落盘（occurrences === 1，替换计数恒为 1）
	const updated = content.replace(params.oldText, params.newText);
	fs.writeFileSync(targetPath, updated, "utf-8");

	const lines = updated.split("\n").length;

	// 6. 冲突报告（非阻断——文件名未变，冲突集与编辑前相同）
	const conflicts = detectConflicts(
		targetDir,
		target.fileName,
		parseFileName(target.fileName),
	);
	const text =
		`✅ 已编辑记忆: ${target.fileName} (替换 1 处, 共 ${lines} 行, ${effectiveScope})` +
		formatConflictReport(conflicts);

	return { content: [{ type: "text", text }], details: {} };
}
