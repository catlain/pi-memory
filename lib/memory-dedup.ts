/**
 * Memory Dedup — 存量近重复审计纯函数（memory_index「近重复审计」段单源，设计 D2）
 *
 * 输入同层文件清单（文件名 + topic + kw 段原项），两两比较输出分级候选对清单：
 * 冲突级异常（topic 全等或 kw 重叠 ≥ 3——写入面理论已拦截，仅存量遗留可产生）在前、
 * 近重复候选（共享 1–2 kw）在后。只报不合——合并/删除/改名的取舍属 AI 会话
 * （memory-management 纪律），本模块不做任何内容治理。
 *
 * kw 归一复用既有单源（ADR-0045）：kw 段由调用方经 memory-parser.parseKwSegments
 * 提取原项传入，本模块经 word-entry.parseWordEntry 剥 facet 前缀与同义段（= 首形态）、
 * 主词小写——与 keyword-routing.wordEntriesOf 同一条规范化链。
 */

import { type MemoryEntry, parseKwSegments } from "./memory-parser";
import { parseWordEntry } from "./word-entry";

/** 审计明细输出上限（对）；超限截断，total 字段注明候选总对数（设计 D2） */
export const DEDUP_REPORT_LIMIT = 20;

/** 审计输入：keywords 为文件名 kw 段原项（parseKwSegments 提取，规范化由本模块完成） */
export interface DedupEntry {
	fileName: string;
	topic: string;
	keywords: string[];
}

/** 一对文件的比对结果：shared 为归一后共享词（升序），conflict = 冲突级异常 */
export interface DedupPair {
	fileA: string;
	fileB: string;
	shared: string[];
	conflict: boolean;
}

/** 审计报告：conflicts 在前、candidates 在后；total 为截断前候选总对数；truncated 注明截断 */
export interface DedupReport {
	conflicts: DedupPair[];
	candidates: DedupPair[];
	total: number;
	truncated: boolean;
}

/** kw 段归一：trim → 小写 → parseWordEntry 主词（剥 facet 前缀与同义段）；无长度过滤——2.2 归一口径不含判定词表的 ≥2 规则（domain-x=syn 主词单字符亦须参与比较） */
function normalizeKws(raw: string[]): Set<string> {
	const out = new Set<string>();
	for (const k of raw) {
		const s = k.trim().toLowerCase();
		if (s !== "") out.add(parseWordEntry(s, "filename").word);
	}
	return out;
}

/**
 * 存量近重复审计：同层文件两两比较（调用方按层分别传入，模块不感知目录——设计 D2）。
 * 冲突级判据与 conflict-detect 同口径：topic 全等（区分大小写）或归一后 kw 重叠 ≥ 3；
 * 共享 1–2 kw 且 topic 不全等 → 近重复候选。排序三键（段内）：交集大小降序 →
 * 共享词稀缺度升序（稀缺度 = 词在全层参与的对频，共享多词取最小值——稀缺词主导，
 * 设计 D2 / 审查 M-1）→ 文件名字典序。输出上限 DEDUP_REPORT_LIMIT 对，冲突级段
 * 优先占位，候选段补满；total 始终为截断前候选总对数。
 */
export function auditNearDuplicates(entries: DedupEntry[]): DedupReport {
	const items = entries.map((e) => ({
		fileName: e.fileName,
		topic: e.topic,
		kws: normalizeKws(e.keywords),
	}));

	const pairs: DedupPair[] = [];
	for (let i = 0; i < items.length; i++) {
		for (let j = i + 1; j < items.length; j++) {
			const a = items[i];
			const b = items[j];
			const shared = [...a.kws].filter((w) => b.kws.has(w)).sort();
			const conflict = a.topic === b.topic || shared.length >= 3;
			if (shared.length === 0 && !conflict) continue;
			pairs.push({ fileA: a.fileName, fileB: b.fileName, shared, conflict });
		}
	}

	// 稀缺度对频在全层全对集（含冲突级对）上统计；shared 已去重，直接计数
	const pairFreq = new Map<string, number>();
	for (const p of pairs) {
		for (const w of p.shared) pairFreq.set(w, (pairFreq.get(w) ?? 0) + 1);
	}
	const scarcity = (p: DedupPair): number =>
		Math.min(...p.shared.map((w) => pairFreq.get(w) ?? 0));

	const byRank = (x: DedupPair, y: DedupPair): number => {
		if (x.shared.length !== y.shared.length) {
			return y.shared.length - x.shared.length;
		}
		const d = scarcity(x) - scarcity(y);
		if (d !== 0) return d;
		if (x.fileA !== y.fileA) return x.fileA < y.fileA ? -1 : 1;
		return x.fileB < y.fileB ? -1 : x.fileB > y.fileB ? 1 : 0;
	};

	const conflicts = pairs.filter((p) => p.conflict).sort(byRank);
	const candidates = pairs.filter((p) => !p.conflict).sort(byRank);
	const keptConflicts = conflicts.slice(0, DEDUP_REPORT_LIMIT);
	const keptCandidates = candidates.slice(0, DEDUP_REPORT_LIMIT - keptConflicts.length);

	return {
		conflicts: keptConflicts,
		candidates: keptCandidates,
		total: pairs.length,
		truncated: pairs.length > DEDUP_REPORT_LIMIT,
	};
}

// ── memory_index 输出层接线（memory-index-observability D2，additive 导出）──

/** 审计输入构造：kw 段经单源 parseKwSegments 提取原项，规范化由本模块完成（ADR-0045 同源） */
export function dedupEntriesOf(entries: MemoryEntry[]): DedupEntry[] {
	return entries.map((e) => ({
		fileName: e.file,
		topic: e.topic,
		keywords: parseKwSegments(e.file),
	}));
}

/** 审计小节文本：冲突级在前、候选在后、截断注明总对数、无候选输出单行（设计 D2） */
export function auditSectionText(
	scope: "L1" | "L2",
	entries: MemoryEntry[],
): string[] {
	const report = auditNearDuplicates(dedupEntriesOf(entries));
	const lines: string[] = [`\n## 近重复审计 — ${scope}`];
	const pairText = (p: (typeof report.conflicts)[number]): string => {
		const shared =
			p.shared.length > 0 ? `共享 kw: ${p.shared.join(", ")}` : "topic 全等";
		return `${p.fileA} ↔ ${p.fileB}（${shared}）`;
	};
	for (const p of report.conflicts) lines.push(`- 冲突级异常：${pairText(p)}`);
	for (const p of report.candidates) lines.push(`- 近重复候选：${pairText(p)}`);
	if (lines.length === 1) lines.push("无近重复候选。");
	if (report.truncated) {
		lines.push(
			`（候选总对数 ${report.total}，已截断为前 ${report.conflicts.length + report.candidates.length} 对）`,
		);
	}
	return lines;
}
