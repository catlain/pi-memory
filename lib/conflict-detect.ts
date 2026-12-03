/**
 * Memory 冲突检测 — 同目录中 topic 或关键词重叠检查
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { parseFileName } from "./memory-parser";
import { formatConflictList } from "./tool-shared";

/** 检测同目录中与目标文件存在 topic 或关键词重叠的文件 */
export function detectConflicts(
	dir: string,
	newFileName: string,
	newParsed: ReturnType<typeof parseFileName>,
): Array<{ name: string; reason: string }> {
	const results: Array<{ name: string; reason: string }> = [];
	const newKeywords = new Set(newParsed.keywords);
	const newTopic = newParsed.topic;

	for (const f of fs.readdirSync(dir)) {
		if (!f.endsWith(".md") || f === "MEMORY.md" || f === newFileName) continue;
		const existing = parseFileName(f);
		if (!existing) continue;

		// 同 topic → 冲突
		if (existing.topic === newTopic) {
			const lines = fs
				.readFileSync(path.join(dir, f), "utf-8")
				.split("\n").length;
			results.push({ name: f, reason: `同topic, ${lines}行` });
			continue;
		}
		// 关键词重叠 ≥ 3 → 冲突
		const overlap = existing.keywords.filter((k: string) =>
			newKeywords.has(k),
		).length;
		if (overlap >= 3) {
			const lines = fs
				.readFileSync(path.join(dir, f), "utf-8")
				.split("\n").length;
			results.push({ name: f, reason: `${overlap}关键词重叠, ${lines}行` });
		}
	}
	return results;
}

/**
 * 冲突候选报告段（非阻断形态）——供 memory_edit 落盘后 surfaced 既有冲突
 * （文件名未变，冲突集与编辑前相同；报告不拒绝）。与 detectConflicts 同文件单源。
 */
export function formatConflictReport(
	conflicts: Array<{ name: string; reason: string }>,
): string {
	if (conflicts.length === 0) return "";
	const conflictList = formatConflictList(conflicts);
	return `\n\n⚠️ 语义冲突候选（编辑已落盘，仅报告不阻断，建议整理）：\n${conflictList}`;
}
