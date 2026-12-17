/** Memory Update — memory_update execute 职责链（D2，从 index.ts 下沉）：
 * 目标解析 → 文件名/内容/总数校验 → 冲突检测 → 落盘+索引重建 → 成功消息。
 * 错误文本与既有行为逐字一致；返回既有工具结果形状。 */

import * as fs from "node:fs";
import * as path from "node:path";
import { detectConflicts } from "./conflict-detect";
import { parseFileName } from "./memory-parser";
import { summarizeOverwrite } from "./overwrite-diff";
import {
	AGENT_DIR,
	HARD_FILE_LIMIT,
	HINT_FILE_LIMIT,
	MAX_FILE_LINES,
	SOFT_FILE_LIMIT,
} from "./types";
import { formatConflictList, parseScope, reject } from "./tool-shared";
import { checkKeywordFacets, rebuildIndex } from "./writer";
import {
	isLockTimeoutError,
	lockTimeoutResult,
	withWriteToolLocks,
} from "./write-lock";

/** 单文件内容字节上限（50KB） */
const MAX_CONTENT_BYTES = 50_000;

/** memory_update 工具结果形状（与 index.ts 既有返回一致） */
export interface MemoryToolResult {
	content: Array<{ type: "text"; text: string }>;
	details: Record<string, never>;
	/** 与 SDK AgentToolResult.isError 对齐——写工具拿锁超时回执用「report a failure without throwing」 */
	isError?: boolean;
}

/** memory_update 工具入参（parameters schema 对应） */
export interface MemoryUpdateParams {
	fileName: string;
	content: string;
	scope?: "L1" | "L2";
}

/** 目标解析：L1 → AGENT_DIR 下；L2 → {cwd}/.pi/memory 下 */
export function resolveTargets(
	effectiveScope: "L1" | "L2",
	cwd: string,
): { targetDir: string; indexPath: string } {
	return effectiveScope === "L1"
		? {
				targetDir: path.join(AGENT_DIR, "memory"),
				indexPath: path.join(AGENT_DIR, "MEMORY.md"),
			}
		: {
				targetDir: path.join(cwd, ".pi", "memory"),
				indexPath: path.join(cwd, ".pi", "memory", "MEMORY.md"),
			};
}

/** 文件名安全校验：剥 .md 再补回（统一后缀），拒绝路径分隔符；非法返回 null */
export function sanitizeFileName(rawName: string): string | null {
	const fileName = `${rawName.replace(/\.md$/, "")}.md`;
	if (fileName.includes("/") || fileName.includes("\\")) return null;
	return fileName;
}

/** 内容限制校验：字节上限 + 行数上限；超限返回既有错误文本，通过返回 null */
export function checkContentLimits(content: string): string | null {
	const contentBytes = Buffer.byteLength(content, "utf-8");
	if (contentBytes > MAX_CONTENT_BYTES) {
		return `❌ 内容 ${(contentBytes / 1024).toFixed(1)}KB 超过 ${MAX_CONTENT_BYTES / 1000}KB 限制`;
	}
	const contentLines = content.split("\n").length;
	if (contentLines > MAX_FILE_LINES) {
		return `❌ 内容 ${contentLines} 行，超过 ${MAX_FILE_LINES} 行硬限制，请精简或拆分后重试`;
	}
	return null;
}

/** 统计目标目录下的记忆文件数（.md 且排除 MEMORY.md）；目录不存在按 0 */
export function countMemoryFiles(targetDir: string): number {
	return fs.existsSync(targetDir)
		? fs
				.readdirSync(targetDir)
				.filter((f) => f.endsWith(".md") && f !== "MEMORY.md").length
		: 0;
}

/** 总数硬限制检查：覆盖不增加总数；超 HARD_FILE_LIMIT 返回既有错误文本，通过返回 null */
export function checkTotalLimit(
	effectiveScope: "L1" | "L2",
	totalFiles: number,
	isOverwrite: boolean,
): string | null {
	const effectiveTotal = isOverwrite ? totalFiles : totalFiles + 1;
	if (effectiveTotal > HARD_FILE_LIMIT) {
		return `❌ ${effectiveScope} 记忆文件已达 ${totalFiles} 个（硬限制 ${HARD_FILE_LIMIT}），拒绝写入。请先用 memory_index 查看，合并/删除后重试。`;
	}
	return null;
}

/** 冲突检测编排：同 topic 或重叠 ≥3 → 拼装既有冲突拒绝消息；无冲突返回 null */
export function buildConflictMessage(
	targetDir: string,
	fileName: string,
	parsed: ReturnType<typeof parseFileName>,
): string | null {
	if (!fs.existsSync(targetDir)) return null;
	const conflicts = detectConflicts(targetDir, fileName, parsed);
	if (conflicts.length === 0) return null;
	const conflictList = formatConflictList(conflicts);
	return [
		`❌ 检测到相关记忆，拒绝写入。请先处理冲突：`,
		``,
		conflictList,
		``,
		`处理方法（按优先级）：`,
		`1. 合并：内容互补 → 读取所有冲突文件 → 整合为一份 → 用 memory_update 覆盖其中一个的文件名 → 删除其余文件`,
		`2. 取代：新内容完全覆盖旧结论 → 改用冲突文件的文件名写入（覆盖），不要新建`,
		`3. 确认不相关 → 在 fileName 中调整 topic 或关键词使重叠 < 3，再重试`,
		``,
		`⚠️ 不允许无视此提示。必须处理冲突后才能写入。`,
	].join("\n");
}

/** 成功消息：✅ 动作 + 覆写漂移摘要（仅覆写，设计 D1）+ 文件数提示三档（>SOFT ⚠️ / >HINT 💡 / 无） */
export function buildSuccessMessage(opts: {
	fileName: string;
	contentLines: number;
	effectiveScope: "L1" | "L2";
	totalFiles: number;
	isOverwrite: boolean;
	overwriteSummary?: string;
}): string {
	const action = opts.isOverwrite ? "覆盖" : "新建";
	const overwriteSection = opts.overwriteSummary ? `\n${opts.overwriteSummary}` : "";
	const totalWarning =
		opts.totalFiles > SOFT_FILE_LIMIT
			? `\n⚠️ ${opts.effectiveScope} 记忆文件 ${opts.totalFiles} 个，接近 ${HARD_FILE_LIMIT} 硬限制，请尽快清理合并`
			: opts.totalFiles > HINT_FILE_LIMIT
				? `\n💡 ${opts.effectiveScope} 记忆文件 ${opts.totalFiles} 个，注意控制数量`
				: "";

	return `✅ ${action}: ${opts.fileName} (${opts.contentLines} 行)${overwriteSection}${totalWarning}`;
}

/** memory_update 编排入口：串联全部校验，通过后落盘并重建索引；消息文本与拆分前逐字一致 */
export function executeMemoryUpdate(
	params: MemoryUpdateParams,
	cwd: string,
): MemoryToolResult {
	const effectiveScope = parseScope(params.scope);
	const { targetDir, indexPath } = resolveTargets(effectiveScope, cwd);

	fs.mkdirSync(targetDir, { recursive: true });

	// 安全检查：只允许 .md 文件，不允许路径遍历
	const fileName = sanitizeFileName(params.fileName);
	if (fileName === null) return reject("❌ 文件名不允许包含路径分隔符");

	const filePath = path.join(targetDir, fileName);
	const parsed = parseFileName(fileName);

	// 写入侧校验（单源 checkKeywordFacets：三项升硬规则 + 非法 facet/字符拒绝；缺前缀一律拒绝——memory-write-guard D3）。
	// 纯参数校验，不读盘面、无 TOCTOU 价值，与父目录创建同理在取锁前完成；
	// 且含 Windows 保留字符（: | 等）的目标名锁键不可构造，必须先拒才能取锁。
	const facetError = checkKeywordFacets(parsed);
	if (facetError != null) return reject(facetError);

	// 写锁临界区（design D3）：盘面校验/总数/冲突/漂移摘要/落盘/rebuildIndex 全在锁内（校验以锁内盘面为准），
	// 同步临界区不得含 await（design D3 v3）；临界区起点 = 首个盘面读取点 existsSync
	try {
		return withWriteToolLocks([filePath], indexPath, () => {
			const isOverwrite = fs.existsSync(filePath);
			const contentError = checkContentLimits(params.content);
			if (contentError) return reject(contentError);
			const contentLines = params.content.split("\n").length;

			// 记忆总数硬限制 — 先检查再写
			const totalFiles = countMemoryFiles(targetDir);
			const totalError = checkTotalLimit(effectiveScope, totalFiles, isOverwrite);
			if (totalError) return reject(totalError);

			// 写入前检测冲突：同 topic 或高关键词重叠 → 硬拒绝
			const conflictMessage = buildConflictMessage(targetDir, fileName, parsed);
			if (conflictMessage) return reject(conflictMessage);

			// 覆写漂移摘要（D1 非阻断，新建不注入）：落盘前读原文行集合比对
			const overwriteSummary = isOverwrite
				? summarizeOverwrite(fs.readFileSync(filePath, "utf-8"), params.content)
				: undefined;

			// 所有检查通过，写入文件
			fs.writeFileSync(filePath, params.content, "utf-8");
			// 全量重建索引，保证索引 === 磁盘（裸调用——锁由 withWriteToolLocks 持有，writer 无锁，
			// design D3 v3 不可重入约束；writer 无锁见 D2 v3）
			rebuildIndex(targetDir, indexPath, effectiveScope);

			return {
				content: [
					{
						type: "text",
						text: buildSuccessMessage({
							fileName,
							contentLines,
							effectiveScope,
							totalFiles,
							isOverwrite,
							overwriteSummary,
						}),
					},
				],
				details: {},
			};
		});
	} catch (err) {
		// 拿锁超时 → fail-closed 错误回执（design D4）；非超时错误原样上抛
		if (isLockTimeoutError(err)) return lockTimeoutResult(fileName);
		throw err;
	}
}
