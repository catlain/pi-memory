/**
 * 覆写漂移摘要 — memory_update 覆写既有文件时的行集合比对与摘要文案（非阻断）
 */

/** 追加 memory_edit 指引的删除行数下限（设计 D1 双条件之一） */
export const OVERWRITE_HINT_MIN_LINES = 5;

/** 追加 memory_edit 指引的删除行占比下限，分母为原文行数（设计 D1 双条件之二） */
export const OVERWRITE_HINT_RATIO = 0.3;

/** 漂移摘要与指引文案（spec Requirement「覆写漂移摘要报告」单源） */
const OVERWRITE_HINT_TEXT = "大规模重写检测到，局部精确修改优先使用 memory_edit";

/** 行集合比对结果：删除行 = 原文有而新文无，新增行 = 新文有而原文无 */
export interface OverwriteDiff {
	removedLines: number;
	addedLines: number;
}

/** 内容按行切分为 trim 后的非空行集合（重复行按单行计，集合语义） */
function toLineSet(content: string): Set<string> {
	const lines = new Set<string>();
	for (const line of content.split("\n")) {
		const trimmed = line.trim();
		if (trimmed !== "") lines.add(trimmed);
	}
	return lines;
}

/**
 * 计算覆写漂移：行集合比对（trim 后集合差），不引入第三方 diff 库。
 * 整段重排会读出大删大增——漂移大的正确信号，可接受（设计 D1）。
 */
export function computeOverwriteDiff(
	oldContent: string,
	newContent: string,
): OverwriteDiff {
	const oldSet = toLineSet(oldContent);
	const newSet = toLineSet(newContent);
	let removedLines = 0;
	for (const line of oldSet) {
		if (!newSet.has(line)) removedLines++;
	}
	let addedLines = 0;
	for (const line of newSet) {
		if (!oldSet.has(line)) addedLines++;
	}
	return { removedLines, addedLines };
}

/**
 * 漂移摘要文案（始终可见）；删除行数与占比同时达阈值时追加 memory_edit 优先指引（非阻断）。
 * oldLineCount 为原文行数，由调用方传入；原文 0 行时占比记 0，不触发指引。
 */
export function buildOverwriteSummary(
	diff: OverwriteDiff,
	oldLineCount: number,
): string {
	const summary = `本次覆写相对原文 -${diff.removedLines} 行 / +${diff.addedLines} 行`;
	const ratio = oldLineCount > 0 ? diff.removedLines / oldLineCount : 0;
	if (
		diff.removedLines >= OVERWRITE_HINT_MIN_LINES &&
		ratio >= OVERWRITE_HINT_RATIO
	) {
		return `${summary}\n\n⚠️ ${OVERWRITE_HINT_TEXT}`;
	}
	return summary;
}

/** 组合便捷入口：覆写场景一键产出漂移摘要段（行数口径 raw split）；新建场景由调用方短路不调用。 */
export function summarizeOverwrite(oldContent: string, newContent: string): string {
	return buildOverwriteSummary(computeOverwriteDiff(oldContent, newContent), oldContent.split("\n").length);
}
