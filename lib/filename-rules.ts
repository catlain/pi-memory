/**
 * Memory 文件名硬校验规则 — 三项升硬阻断（memory-write-guard design D3）
 *
 * 五类 facet 是 ADR-0044 受控封闭集：封闭集的完整性靠写入侧拦截维持，
 * 「缺前缀警告放行」与封闭集语义矛盾（C10 实证 AI 无视警告史）→ 三项一律拒绝。
 *
 * 校验对象为 parseFileName 产物（topic + keywords），三项规则：
 * - kw 条目数 > MAX_KW_COUNT → 拒绝
 * - kw 任一条目缺 facet 前缀 → 拒绝（全缺与混合形态逐 kw 判定，消息点名缺前缀者）
 * - topic 段含非 ASCII → 拒绝（口径是「非 ASCII」而非「仅 [a-z0-9-]」——L1 存量 ASCII 大写/下划线合规）
 *
 * 拒绝消息统一三段式：拒绝原因 / 合法值（受控五类）/ 修正指引。
 * 读侧（parseWordEntry / parseKwSegments / keyword-routing）不消费本模块——
 * 升硬只覆盖写路径，存量旧名文件仍可被词表解析（legacy 回退不变）。
 */

import { FACETS } from "./word-entry";

/** kw 条目数上限（每文件最多 5 个关键词条目） */
export const MAX_KW_COUNT = 5;

/** 受控五类清单（错误信息展示用；派生自 word-entry FACETS 单源） */
export const FACET_LIST = [...FACETS].join(" / ");

/** 前缀样式探测：字母段 + `-`/`:` —— 识别「试图写 facet 前缀」的词形（受控与否再判） */
export const PREFIXISH = /^[A-Za-z][A-Za-z0-9]*[-:]/;

/** 三段式第三段：合法值 + 修正指引（三条拒绝文案共用） */
const RETRY_HINT =
	`受控五类：${FACET_LIST}。` +
	"kw 请改写为 `facet-主词`（如 `tech-duckdb`）或同义 `facet-主词=同义`（如 `domain-子代理=subagent`）后重试。";

/** kw 条目数校验：超过 MAX_KW_COUNT 拒绝（trim 后空条目不计，对齐既有校验 continue 语义） */
export function checkKwCount(keywords: string[]): string | null {
	const count = keywords.filter((k) => k.trim() !== "").length;
	if (count > MAX_KW_COUNT) {
		return [
			`❌ kw 段 ${count} 条超过上限 ${MAX_KW_COUNT} — 每文件最多 ${MAX_KW_COUNT} 个关键词条目。`,
			RETRY_HINT,
		].join("\n");
	}
	return null;
}

/** kw 缺前缀校验：任一条目缺 facet 前缀 → 拒绝，消息点名第一个缺前缀者（全缺与混合形态同拒） */
export function checkKwPrefix(keywords: string[]): string | null {
	for (const raw of keywords) {
		const kw = raw.trim();
		if (!kw) continue;
		if (!PREFIXISH.test(kw)) {
			return [
				`❌ 关键词「${kw}」缺少 facet 前缀 — kw 段每一条目必须带受控前缀（全缺与混合形态同样拒绝）。`,
				RETRY_HINT,
			].join("\n");
		}
	}
	return null;
}

/** topic 段校验：含非 ASCII 字符 → 拒绝（ASCII 大写/`_` 等合规，不扩大到 [a-z0-9-]） */
export function checkTopicAscii(topic: string): string | null {
	if (!/^[\x00-\x7F]*$/.test(topic)) {
		return [
			`❌ topic 段「${topic}」含非 ASCII 字符 — topic 段不接受中文等非 ASCII 字符。`,
			`请改用英文 topic（ASCII 字母/数字/\`-\`/\`_\` 均可）后重试。${RETRY_HINT}`,
		].join("\n");
	}
	return null;
}

/** 组合入口：三项硬规则（kw 数量 → kw 缺前缀 → topic 非 ASCII），返回首个拒绝原因或 null */
export function checkFilenameRules(
	parsed: { topic: string; keywords: string[] },
): string | null {
	return (
		checkKwCount(parsed.keywords) ??
		checkKwPrefix(parsed.keywords) ??
		checkTopicAscii(parsed.topic)
	);
}
