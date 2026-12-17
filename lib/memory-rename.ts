/**
 * Memory Rename — 记忆文件重命名（同层 L1→L1 / L2→L2；跨层拒并提示 delete + update 重组，ADR-046）
 * 职责链：安全校验 → 同层限定 → to 侧 facet 校验（锁外）→ 目录存在性预判（锁外）
 *   → 锁内 from 存在 / to 不存在 / detectConflicts 写前阻断（冲突集豁免 from）
 *   → 改名 → rebuildIndex 同步。
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { detectConflicts } from "./conflict-detect";
import { parseFileName } from "./memory-parser";
import { resolveMemoryTarget } from "./memory-target";
import {
	countMemoryFiles,
	resolveTargets,
	type MemoryToolResult,
} from "./memory-update";
import { formatConflictList, parseScope, reject } from "./tool-shared";
import { checkKeywordFacets, rebuildIndex } from "./writer";
import { isLockTimeoutError, lockTimeoutResult, withWriteToolLocks } from "./write-lock";

/** memory_rename 工具入参（parameters schema 对应） */
export interface MemoryRenameParams {
	from: string;
	to: string;
	/** from 所在层（默认 L2） */
	scope?: "L1" | "L2";
	/** to 所在层（默认随 scope） */
	toScope?: "L1" | "L2";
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
	const fromScope = parseScope(params.scope);
	const toScope: "L1" | "L2" =
		params.toScope === "L1" || params.toScope === "L2" ? params.toScope : fromScope;

	// 1. from / to 文件名安全校验（双向：`..` / 分隔符 / MEMORY.md）
	const fromT = resolveMemoryTarget(params.from);
	if (fromT.error != null) return reject(fromT.error);
	const toT = resolveMemoryTarget(params.to);
	if (toT.error != null) return reject(toT.error);

	// 2. 同层限定预判（纯路径计算；锁外保留——toScope 目录不存在时 to 锁键不可构造，
	// 跨层请求须在取锁前拒绝；禁 normalize + ===，pi-roadmap 判例）
	const fromDir = resolveTargets(fromScope, cwd).targetDir;
	const toResolved = resolveTargets(toScope, cwd);
	const toDir = toResolved.targetDir;
	const indexPath = toResolved.indexPath;
	const crossLayerMsg =
		`❌ 不支持跨层移动: ${fromT.fileName} (${fromScope}) → ${toT.fileName} (${toScope})。` +
		"同层限定 L1→L1 / L2→L2；跨层重组请用 memory_delete + memory_update（内容原样写入目标层）。";
	if (!isSameDir(fromDir, toDir)) return reject(crossLayerMsg);

	// 3. 锁键构造前重校验（to 文件名含 Windows 非法字符时 to 锁键不可构造——
	// 纯参数校验无 TOCTOU 价值，须先于取锁；与 update 的 facet 校验同构）
	const parsedTo = parseFileName(toT.fileName);
	const facetCheck = checkKeywordFacets(parsedTo);
	if (facetCheck != null) return reject(facetCheck);

	// 4. 锁键构造（锁外目标解析——design D3；from+to 双锁按路径字典序由编排入口固定取锁顺序，D2）
	const fromPath = path.join(fromDir, fromT.fileName);
	const toPath = path.join(toDir, toT.fileName);

	// 「源文件不存在」拒绝回执单源：锁内校验与锁外目录预判共用同一构造（不复制文案）
	const fromMissing = () => reject(`❌ 源文件不存在: ${fromT.fileName}（${fromScope}）`);

	// 锁载体可构造性预判（design D3 实施期增补；先于取锁，且不建目录）：from 所在目录
	// 不存在时 from 锁载体 `${fromPath}.lock` 的非递归 mkdir 必抛 ENOENT（不走重试、
	// 不转超时文案）——同层限定已保证 to 同目录，预判 from 即覆盖双锁；
	// 取锁前以既有「源文件不存在」语义回执（与锁内拒绝同一构造）
	if (!fs.existsSync(path.dirname(fromPath))) return fromMissing();

	// 写锁临界区（design D2/D3）：from 存在 / to 不存在 / 冲突检测（豁免 from）/
	// 改名 / rebuildIndex 全在锁内，以锁内盘面为准；同步临界区不得含 await（design D3 v3）；
	// to 的 facet 校验（纯参数）在锁外（锁键可构造性前提）
	try {
		return withWriteToolLocks([fromPath, toPath], indexPath, () => {
			// 5. from 存在 / to 不存在（锁内盘面为准，改名不覆盖）
			if (!fs.existsSync(fromPath)) return fromMissing();
			if (fs.existsSync(toPath)) {
				return reject(
					`❌ 目标文件已存在: ${toT.fileName}（${toScope}）— 重命名不覆盖既有文件；若要合并内容请用 memory_update`,
				);
			}

			// 6. 对 to 冲突检测（写前阻断；冲突集豁免 from——to 取代 from，不构成双文件，否则 kw-only 改名被卡死）
			const conflicts = detectConflicts(toDir, toT.fileName, parsedTo).filter(
				(c) => c.name !== fromT.fileName,
			);
			if (conflicts.length > 0) {
				const conflictList = formatConflictList(conflicts);
				return reject(
					`❌ 改名被拒绝（与既有文件语义冲突，原文件保持不变）：\n${conflictList}\n` +
						"请改用合并（memory_update 整理内容后 memory_delete 冗余文件）或直接 memory_delete。",
				);
			}

			// 7. 改名（目标路径反斜杠转正斜杠后写入）→ rebuildIndex 同步
			// （裸调用——锁由 withWriteToolLocks 持有，writer 无锁，
			// design D3 v3 不可重入约束；writer 无锁见 D2 v3）
			fs.renameSync(fromPath, toPath.replace(/\\/g, "/"));
			rebuildIndex(toDir, indexPath, toScope);
			const remaining = countMemoryFiles(toDir);

			const text =
				`✅ 已重命名: ${fromT.fileName} → ${toT.fileName} (${toScope})\n` +
				`✅ MEMORY.md 索引已同步 (${remaining} 个记忆文件)`;
			return { content: [{ type: "text", text }], details: {} };
		});
	} catch (err) {
		// 拿锁超时 → fail-closed 错误回执（design D4）；非超时错误原样上抛
		if (isLockTimeoutError(err)) return lockTimeoutResult(fromT.fileName);
		throw err;
	}
}
