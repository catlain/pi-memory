/**
 * Memory Rename — 记忆文件重命名（同层 L1→L1 / L2→L2；跨层拒并提示 delete + update 重组，ADR-046）
 * 职责链：安全校验 → 同层限定 → from 存在 / to 不存在 → to 过 checkKeywordFacets
 *   → detectConflicts 写前阻断（冲突集豁免 from）→ 改名 → rebuildIndex 同步。
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { detectConflicts } from "./conflict-detect";
import { parseFileName } from "./memory-parser";
import { resolveMemoryTarget } from "./memory-target";
import { resolveTargets, type MemoryToolResult } from "./memory-update";
import { checkKeywordFacets, rebuildIndex } from "./writer";

/** memory_rename 工具入参（parameters schema 对应） */
export interface MemoryRenameParams {
	from: string;
	to: string;
	/** from 所在层（默认 L2） */
	scope?: "L1" | "L2";
	/** to 所在层（默认随 scope） */
	toScope?: "L1" | "L2";
}

/** 统一拒绝结果构造（对齐 memory-update.ts 既有 reject 模式） */
function reject(text: string): MemoryToolResult {
	return { content: [{ type: "text", text }], details: {} };
}

/** 目录同一性：path.relative === "" 或大小写无关比较（禁 normalize + ===，pi-roadmap 判例） */
export function isSameDir(a: string, b: string): boolean {
	if (path.relative(a, b) === "") return true;
	return a.toLowerCase() === b.toLowerCase();
}

export async function executeMemoryRename(
	params: MemoryRenameParams,
	cwd: string,
): Promise<MemoryToolResult> {
	const fromScope: "L1" | "L2" = params.scope === "L1" ? "L1" : "L2";
	const toScope: "L1" | "L2" =
		params.toScope === "L1" || params.toScope === "L2" ? params.toScope : fromScope;

	// 1. from / to 文件名安全校验（双向：`..` / 分隔符 / MEMORY.md）
	const fromT = resolveMemoryTarget(params.from);
	if (fromT.error != null) return reject(fromT.error);
	const toT = resolveMemoryTarget(params.to);
	if (toT.error != null) return reject(toT.error);

	// 2. 同层限定（目录同一性，先于文件 IO——跨层请求无需真实文件即可拒绝；禁 normalize + ===）
	const fromDir = resolveTargets(fromScope, cwd).targetDir;
	const toDir = resolveTargets(toScope, cwd).targetDir;
	if (!isSameDir(fromDir, toDir)) {
		return reject(
			`❌ 不支持跨层移动: ${fromT.fileName} (${fromScope}) → ${toT.fileName} (${toScope})。` +
				"同层限定 L1→L1 / L2→L2；跨层重组请用 memory_delete + memory_update（内容原样写入目标层）。",
		);
	}

	// 3. from 存在 / to 不存在（改名不覆盖）
	const fromPath = path.join(fromDir, fromT.fileName);
	const toPath = path.join(toDir, toT.fileName);
	if (!fs.existsSync(fromPath)) {
		return reject(`❌ 源文件不存在: ${fromT.fileName}（${fromScope}）`);
	}
	if (fs.existsSync(toPath)) {
		return reject(
			`❌ 目标文件已存在: ${toT.fileName}（${toScope}）— 重命名不覆盖既有文件；若要合并内容请用 memory_update`,
		);
	}

	// 4. to 文件名 kw 段过写入校验（单源 checkKeywordFacets，挂点 parseFileName 之后）
	const parsedTo = parseFileName(toT.fileName);
	const facetCheck = checkKeywordFacets(parsedTo.keywords);
	if (facetCheck.error != null) return reject(facetCheck.error);

	// 5. 对 to 冲突检测（写前阻断；冲突集豁免 from——to 取代 from，不构成双文件，否则 kw-only 改名被卡死）
	const conflicts = detectConflicts(toDir, toT.fileName, parsedTo).filter(
		(c) => c.name !== fromT.fileName,
	);
	if (conflicts.length > 0) {
		const conflictList = conflicts.map((c) => `  - ${c.name} (${c.reason})`).join("\n");
		return reject(
			`❌ 改名被拒绝（与既有文件语义冲突，原文件保持不变）：\n${conflictList}\n` +
				"请改用合并（memory_update 整理内容后 memory_delete 冗余文件）或直接 memory_delete。",
		);
	}

	// 6. 改名（目标路径反斜杠转正斜杠后写入）→ rebuildIndex 同步
	fs.renameSync(fromPath, toPath.replace(/\\/g, "/"));
	const { indexPath } = resolveTargets(toScope, cwd);
	rebuildIndex(toDir, indexPath, toScope);
	const remaining = fs.readdirSync(toDir).filter((f) => f.endsWith(".md") && f !== "MEMORY.md").length;

	const text =
		`✅ 已重命名: ${fromT.fileName} → ${toT.fileName} (${toScope})\n` +
		`✅ MEMORY.md 索引已同步 (${remaining} 个记忆文件)`;
	return { content: [{ type: "text", text }], details: {} };
}
