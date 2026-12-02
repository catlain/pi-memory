/**
 * Memory Tools — 文件写入与索引重建
 *
 * 索引（MEMORY.md）以磁盘文件为唯一真相源。
 * 每次 write 后全量重建索引，保证索引与磁盘始终一致。
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { checkFilenameRules, FACET_LIST, PREFIXISH } from "./filename-rules";
import { scanMemoryDir } from "./memory-parser";
import { MAX_FILE_LINES } from "./types";
import { facetOrigin } from "./word-entry";

/**
 * 全量重建 MEMORY.md 索引
 *
 * 扫描 targetDir 下所有 .md 文件（排除 MEMORY.md 自身），
 * 生成 表格 + 链接区，覆盖写入 indexPath。
 *
 * 这是保证「索引 === 磁盘」的唯一函数。
 */
export function rebuildIndex(
	targetDir: string,
	indexPath: string,
	scope: "L1" | "L2",
): void {
	const entries = scanMemoryDir(targetDir, scope);

	if (entries.length === 0) {
		// 没有记忆文件时，写一个空索引（或删除索引）
		if (fs.existsSync(indexPath)) {
			fs.writeFileSync(indexPath, "", "utf-8");
		}
		return;
	}

	const scopeTitle = scope === "L1" ? "Global Memory Index (L1)" : "Project Memory Index (L2)";
	const lines: string[] = [
		`# ${scopeTitle}`,
		"",
		"> 自动生成 — 列出所有记忆文件及其关键词摘要；「文件」列为实际文件名（topic--kws.md），可直接 read",
		"",
		`## 文件清单 (${entries.length})`,
		"",
		"| # | 文件 | 关键词 |",
		"|---|------|--------|",
	];

	for (let i = 0; i < entries.length; i++) {
		const e = entries[i];
		const kws = e.keywords.join(", ") || "";
		lines.push(`| ${i + 1} | ${e.file} | ${kws} |`);
	}

	lines.push(""); // trailing newline

	fs.mkdirSync(path.dirname(indexPath), { recursive: true });
	fs.writeFileSync(indexPath, lines.join("\n"), "utf-8");
}

/** 检查文件行数是否超限，返回警告或 null */
export function checkLineCount(filePath: string): string | null {
	if (!fs.existsSync(filePath)) return null;
	const lines = fs.readFileSync(filePath, "utf-8").split("\n").length;
	if (lines > MAX_FILE_LINES) {
		return `⚠️ ${filePath} 超过 ${MAX_FILE_LINES} 行（当前 ${lines} 行），请拆分`;
	}
	return null;
}

// ── kw 段 facet 校验（keyword-taxonomy 节 2 写入侧）─────────

// FACET_LIST / PREFIXISH 已下沉 lib/filename-rules.ts（三项升硬规则与 facet 校验共用单源，memory-write-guard D3）；
// KwFacetCheck 接口随 legacyHint 一并移除——checkKeywordFacets 返回 string | null（对齐 checkContentLimits 形状）。

function facetError(kw: string, prefix: string): string {
	return [
		`❌ 关键词「${kw}」的 facet 前缀「${prefix}」不在受控五类：${FACET_LIST}。`,
		"请改写为受控 facet 前缀（文件名形 `facet-主词`，同义 `facet-主词=同义`）后重试。",
		"注意：`:` 与 `|` 在文件名中非法（NTFS 拒绝写入或 ADS 静默丢失），facet 前缀请用 `-` 形。",
	].join("\n");
}

function charError(kw: string, ch: string): string {
	return [
		`❌ 关键词「${kw}」含文件名非法字符 \`${ch}\`（NTFS 会拒绝写入或 ADS 静默丢失）。`,
		"文件名形请用 `facet-主词`，同义分隔用 `=`（如 `tech-duckdb=duck`）后重试。",
	].join("\n");
}

/**
 * 校验 fileName 的 topic 与 kw 段（memory_update / memory_rename 写路径共用单源，挂点在 parseFileName 之后、写盘前）：
 * - 三项升硬规则（filename-rules.ts 单源：kw > 5 / kw 任一条目缺 facet 前缀逐条判定 / topic 含非 ASCII）→ 非 null 拒绝落盘
 * - 非受控 facet 前缀（`foo:bar` / `foo-bar`）→ 非 null（拒绝落盘，列受控五类）
 * - kw 段含 `|` 或 `:`（文件名载体非法）→ 非 null
 * - 同 facet 同义带前缀（`domain-子代理=domain-sub`）→ 剥前缀容错放行（节 1 既定行为）
 *
 * 升硬（memory-write-guard D3）：legacy 缺前缀「警告放行」已废除——缺前缀一律拒绝；
 * 读侧 legacy 回退不受影响（存量旧名文件仍可被词表解析）。
 */
export function checkKeywordFacets(
	parsed: { topic: string; keywords: string[] },
): string | null {
	for (const raw of parsed.keywords) {
		const kw = raw.trim();
		if (!kw) continue;
		if (kw.includes("|")) return charError(kw, "|");
		if (kw.includes(":")) {
			if (facetOrigin(kw) === "frontmatter")
				return charError(kw, ":"); // 受控前缀+`:` → 改用文件名形
			const m = kw.match(PREFIXISH);
			if (m) return facetError(kw, m[0].slice(0, -1)); // `foo:bar` → 非法 facet
			return charError(kw, ":"); // 无字母前缀样式的 `:` → 纯字符非法
		}
		const m = kw.match(PREFIXISH);
		if (m) {
			if (facetOrigin(kw) === "filename") continue; // 受控 `-` 前缀 → 放行
			return facetError(kw, m[0].slice(0, -1)); // `foo-bar` → 非法 facet
		}
	}

	// 三项升硬规则后置编排：逐 kw facet/字符错先报（按 kw 顺序定位首个问题 kw），
	// 结构性问题（kw 超量 / 缺前缀 / topic 非 ASCII）兜底——混合形态错误消息不漂移
	return checkFilenameRules(parsed);
}
