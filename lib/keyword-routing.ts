import type { KnowledgeAsset } from "./asset-catalog";
import { parseKwSegments } from "./memory-parser";
import { facetOrigin, parseWordEntry, type WordEntry } from "./word-entry";

/** 资产词目集：spec frontmatter 词（frontmatter 形归一）/ 记忆文件名 kw 段词（文件名形归一），统一内部表示 */
function wordEntriesOf(asset: KnowledgeAsset): WordEntry[] {
	if (asset.entry.startsWith("openspec/")) {
		if (asset.kws && asset.kws.length) return asset.kws.map((k) => parseWordEntry(k, "frontmatter"));
		const cap = asset.entry.split("/")[2] ?? "";
		return cap ? [parseWordEntry(cap.toLowerCase(), "filename")] : [];
	}
	const stem = asset.entry.split("/").pop() ?? "";
	return parseKwSegments(stem)
		.map((k) => k.trim().toLowerCase())
		.filter((k) => k.length >= 2)
		.map((k) => parseWordEntry(k, "filename"));
}

/** 资产元数据词表（展示串）：facet 词目转文件名形 `facet-主词`（S2 输出侧统一形），legacy 词原样；spec keywords 优先 / 记忆 kw 段 / capability 名回退 */
export function kwOf(asset: KnowledgeAsset): string[] {
	return wordEntriesOf(asset)
		.map((e) => (e.facet ? `${e.facet}-${e.word}` : e.word))
		.filter((k) => k.length >= 2);
}

/** 词库构建：全部资产词表去重（按长度降序，进判定 question，纯受限选择） */
export function buildVocabulary(assets: KnowledgeAsset[]): string[] {
	const s = new Set<string>();
	for (const a of assets) for (const k of kwOf(a)) s.add(k);
	return [...s].sort((x, y) => y.length - x.length);
}

/** S2 输出 token 归一：词目记法（facet- / facet: 前缀，或含 = 的同义记法）→ 主词；其余原样 */
function normalizeToken(t: string, origin: "filename" | "frontmatter" | null): string {
	const e = parseWordEntry(t, origin ?? "filename");
	return e.facet ? e.word : t;
}

/** LLM 判定输出协议哨兵：单行整行匹配「无」/none/n/a（大小写不敏感）＝判定为空；「单行」由调用方 lines.length===1 保证 */
const JUDGE_SENTINEL_RE = /^(无|none|n\/a)$/i;

/** 判定输出 token 收集共享件（parseKeywords/parseTopics 共用的协议骨架）：长度窗 [2,40] 过滤（parseKeywords 行内已按窗截断时为恒等二次过滤）+ includes 保序去重 + slice(0,5) 上限；空 → null（判定作废） */
function collectJudgeTokens(tokens: string[]): string[] | null {
	const out: string[] = [];
	for (const t of tokens) {
		if (t.length >= 2 && t.length <= 40 && !out.includes(t)) out.push(t);
	}
	return out.length ? out.slice(0, 5) : null;
}

/** 关键词判定输出的行分隔共享常量（parseKeywords/filterByVocabulary 共用；parseTopics 行分隔同字面量） */
export const KEYWORD_LINE_SPLIT_RE = /\r?\n/;

/** 关键词判定输出的词分隔共享常量（parseKeywords/filterByVocabulary 共用；parseTopics 词分隔是另一个不含空白的正则，勿混用） */
export const KEYWORD_TOKEN_SPLIT_RE = /[\s,，、;；]+/;

/** 判定输出解析：词级容错（分隔符拆分 + 短词过滤 + 词目记法归一到主形），返回 null=判定作废。
 *  `|` 不再作一级分隔（同义记法如 `domain-子代理|subagent` 需整词归一）；无 facet 前缀的含 `|` token 仍按旧语义切分 */
export function parseKeywords(raw: string): string[] | null {
	const lines = raw.trim().split(KEYWORD_LINE_SPLIT_RE).map((l) => l.trim()).filter(Boolean);
	if (lines.length === 1 && JUDGE_SENTINEL_RE.test(lines[0])) return [];
	const collected: string[] = [];
	for (const line of lines) {
		const toks: string[] = [];
		for (const t of line.split(KEYWORD_TOKEN_SPLIT_RE)) {
			const origin = facetOrigin(t);
			if (origin || t.includes("=")) toks.push(normalizeToken(t, origin));
			else if (t.includes("|")) toks.push(...t.split("|"));
			else toks.push(t);
		}
		// 行级截断（每行过滤后取前 3）留在调用方；去重/上限/空→null 交 collectJudgeTokens
		collected.push(...toks.filter((t) => t.length >= 2 && t.length <= 40).slice(0, 3));
	}
	return collectJudgeTokens(collected);
}

/** S2 输出词表过滤（白名单）：按共享常量切分 S2 原始输出，在剥前缀之前做成员判定——trim + 小写 ∈ W（W=词表展示形集合，
 *  判定形=展示形：facet 词目 `facet-主词` 连字符形 / legacy 词原样）即原样保留 token（保留原始大小写与前缀，不归一），∉ W 丢弃；
 *  保留 token 每行一个重新拼接返回；全部被滤返回空串（`parseKeywords("")` → null → 既有「S2 空 = 不路由」fail-open 语义）。
 *  哨兵「无/none/n/a」天然 ∉ W → 空串；滤掉的词不进 parseKeywords/matchAssets/buildHintText 的判定依据 */
export function filterByVocabulary(raw: string, vocab: string[]): string {
	const W = new Set(vocab.map((v) => v.trim().toLowerCase()));
	const kept: string[] = [];
	for (const line of raw.split(KEYWORD_LINE_SPLIT_RE)) {
		for (const t of line.split(KEYWORD_TOKEN_SPLIT_RE)) {
			const tok = t.trim();
			if (tok && W.has(tok.toLowerCase())) kept.push(tok);
		}
	}
	return kept.join("\n");
}

/** S1 领域名提取输出解析：领域名是自由文本（无词库约束），按行/顿号切分，剥序号与 markdown 残渣；返回 null=无领域 */
export function parseTopics(raw: string): string[] | null {
	const lines = raw
		.split(KEYWORD_LINE_SPLIT_RE)
		.map((l) =>
			l
				.replace(/[*#`>_]+/g, "")
				.replace(/^\s*\d+[.、)）]\s*/, "")
				.replace(/^[-–—·•]\s*/, "")
				.replace(/[:：→]+$/, "") // 尾部冒号/箭头残渣（冒烟 L1356 实证）
				.replace(/^[-–—·•\s]+$/, "")
				.trim(),
		)
		.filter(Boolean);
	if (lines.length === 1 && JUDGE_SENTINEL_RE.test(lines[0])) return [];
	const collected: string[] = [];
	for (const line of lines) {
		for (const t of line.split(/[、，,;；]+/)) collected.push(t.trim());
	}
	return collectJudgeTokens(collected);
}

/** 资产匹配：对资产清单线性扫描（逐资产 wordEntriesOf 展开同义 forms 后 some/includes 判定；入口对词 trim/小写化、长度 ≥2 过滤）；输入为 S2 词表映射输出（judgeBatch 返回值，经 parseKeywords 归一的词数组），S1 领域名不直接进入匹配；同义 forms 任一命中即选中该资产（按 entry 去重）；无自创兜底，desc 不参与匹配 */
export function matchAssets(keywords: string[], assets: KnowledgeAsset[]): KnowledgeAsset[] {
	const kws = keywords.map((k) => k.trim().toLowerCase()).filter((k) => k.length >= 2);
	const hits: KnowledgeAsset[] = [];
	for (const a of assets) {
		const matched = wordEntriesOf(a).some((e) => e.forms.some((f) => kws.includes(f.toLowerCase())));
		if (matched && !hits.some((h) => h.entry === a.entry)) hits.push(a);
	}
	return hits;
}

/** S1 提取器 system prompt：只命名领域，不判断新不新（推送抑制由 readTracker/promptedSet 程序层负责） */
export const TOPIC_SYSTEM_PROMPT =
	"你是工作记录的领域标注器。你会收到一段 AI 工作记录（含 [叙述]/[tool]/[tool✗] 三类标签行）。" +
	"任务是列出这段记录正在处理的知识领域名称，最多 5 个。" +
	"用该领域在文档或社区里的通用名称（如 OpenSpec、vitest、npm 发布、子代理），不用抽象的动作概括。" +
	"每行一个名称，只输出名称本身；记录里没有可命名的领域时只输出：无。";

/** S2 词表映射器 system prompt：领域名→词表原样词的纯映射，不给批（牵引面只限领域名） */
export const MAP_SYSTEM_PROMPT =
	"你是词表映射器。你会收到若干领域名称和一个关键词词库；词库中每个词自带类别前缀（tech-/domain-/entity-/behavior-/pitfall-）。" +
	"任务：为每个领域名称在词库中找出与之最相关的词，只输出词库里的原样词条（含类别前缀），每行一个，最多 5 个。" +
	"按类别对齐映射：领域名指技术栈、工具或机制名时映 tech- 词（与领域名全等或明确同义）；领域名指知识领域、流程或概念时映 domain- 词；领域名是产品、项目或平台的专名时映 entity- 词，仅当领域名与该词指向同一实体（全等才映，前缀相似的词指向的是另一实体）；领域名描述动作、行为或状态时映 behavior- 词；领域名指向已知问题、坑或故障模式时映 pitfall- 词。" +
	"每个词自带类别标记：领域名与词库词的类别一致且语义对应时输出该词；类别或语义对不上时该领域名留空。" +
	"词库里没有与该领域相关的词就不输出它；全部都不相关时只输出：无。";

/** v3.4 注入文本四要素：判定依据（主题词）+ 完整路径（L1/L2 前缀消歧）+ desc + 行动指引 */
export function buildHintText(
	candidates: KnowledgeAsset[],
	keywords: string[],
	cwd: string,
): { text: string; short: string } {
	const lines = candidates
		.map((a) => {
			const full = a.entry.startsWith("memory/") ? `~/.pi/agent/${a.entry}` : `${cwd}/${a.entry}`;
			return `- ${full}（${a.desc.slice(0, 60) || "关键词见文件名"}）`;
		})
		.join("\n");
	const stems = candidates.map((a) => (a.entry.split("/").pop() ?? "").split("--")[0]).join("、");
	const theme = keywords.join("·"); // R33：展示全词（slice(0,3) 截断隐藏促成匹配的词，可解释性缺口）
	return {
		text:
			`💡 记忆路由：从你近期的工作记录（叙述/工具操作/报错）中识别出主题「${theme}」，` +
			`以下未读知识资产与之匹配（本会话内不会重复提示）：\n${lines}\n若与当前任务相关请 read；无关则忽略即可。`,
		short: `💡 记忆路由（${theme}）：${stems}`,
	};
}
