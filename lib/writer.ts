/**
 * Memory Tools — 文件写入与索引重建
 *
 * 索引（MEMORY.md）以磁盘文件为唯一真相源。
 * 每次 write 后全量重建索引，保证索引与磁盘始终一致。
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { scanMemoryDir } from "./memory-parser";
import { MAX_FILE_LINES } from "./types";
import { FACETS, facetOrigin } from "./word-entry";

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

/** 受控五类清单（错误信息展示用） */
const FACET_LIST = [...FACETS].join(" / ");

/** 前缀样式探测：字母段 + `-`/`:` —— 识别「试图写 facet 前缀」的词形（受控与否再判） */
const PREFIXISH = /^[A-Za-z][A-Za-z0-9]*[-:]/;

/** 全 legacy 时追加在成功文本末尾的迁移指引（任务 2.1 指定文案） */
const LEGACY_HINT =
	"\n💡 已按 legacy 格式写入。建议 kw 采用 facet 前缀语法提升路由命中：" +
	`文件名形 \`tech-duckdb\`、同义 \`domain-子代理=subagent\`（受控五类：${[...FACETS].join("/")}）`;

/** kw 段 facet 校验结果 */
export interface KwFacetCheck {
	/** 拒绝原因（含改写指引）；非 null 时调用方不得落盘 */
	error: string | null;
	/** kw 全部无 facet 前缀时的 legacy 迁移提示；追加在成功文本末尾 */
	legacyHint: string | null;
}

function facetError(kw: string, prefix: string): string {
	return [
		`❌ 关键词「${kw}」的 facet 前缀「${prefix}」不在受控五类：${FACET_LIST}。`,
		"请改写为受控 facet 前缀（文件名形 `facet-主词`，同义 `facet-主词=同义`），或改用无前缀 legacy 词后重试。",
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
 * 校验 fileName kw 段的 facet 前缀（memory_update 写入侧，挂点在 parseFileName 之后、写盘前）：
 * - 非受控 facet 前缀（`foo:bar` / `foo-bar`）→ error 非空（拒绝落盘，列受控五类）
 * - kw 段含 `|` 或 `:`（文件名载体非法）→ error 非空
 * - 全部无 facet 前缀 → 放行 + legacyHint（迁移指引）
 * - 同 facet 同义带前缀（`domain-子代理=domain-sub`）→ 剥前缀容错放行（节 1 既定行为）
 */
export function checkKeywordFacets(keywords: string[]): KwFacetCheck {
	let hasFacet = false;
	for (const raw of keywords) {
		const kw = raw.trim();
		if (!kw) continue;
		if (kw.includes("|")) return { error: charError(kw, "|"), legacyHint: null };
		if (kw.includes(":")) {
			if (facetOrigin(kw) === "frontmatter")
				return { error: charError(kw, ":"), legacyHint: null }; // 受控前缀+`:` → 改用文件名形
			const m = kw.match(PREFIXISH);
			if (m) return { error: facetError(kw, m[0].slice(0, -1)), legacyHint: null }; // `foo:bar` → 非法 facet
			return { error: charError(kw, ":"), legacyHint: null }; // 无字母前缀样式的 `:` → 纯字符非法
		}
		const m = kw.match(PREFIXISH);
		if (m) {
			if (facetOrigin(kw) === "filename") {
				hasFacet = true; // 受控 `-` 前缀 → 放行
				continue;
			}
			return { error: facetError(kw, m[0].slice(0, -1)), legacyHint: null }; // `foo-bar` → 非法 facet
		}
	}
	const legacyHint = keywords.length > 0 && !hasFacet ? LEGACY_HINT : null;
	return { error: null, legacyHint };
}
