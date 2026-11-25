/**
 * Word Entry — 受控 facet 词目解析（keyword-taxonomy 节 1）
 *
 * 双载体词目语法（两种记法解析为同一内部表示 WordEntry）：
 * - 文件名形（NTFS 安全，kw 段禁 `:` 与 `|`）：`facet-主词`，同义 `facet-主词=同义1=同义2`
 * - frontmatter 形（YAML 值内合法）：`facet:主词`，同义 `facet:主词|同义1|同义2`
 *
 * 非法 facet 前缀 / 跨 facet 同义 / 无前缀 → legacy 词原样保留（facet=null，迁移期安全回退，不炸不丢）。
 */

/** 受控 facet 五类（小写封闭集） */
export const FACETS = new Set(["tech", "domain", "entity", "behavior", "pitfall"]);

/** 词目内部表示：主词也在 forms 匹配形态集内 */
export interface WordEntry {
	/** 受控 facet（小写）；legacy 词为 null */
	facet: string | null;
	/** 主词 */
	word: string;
	/** 匹配形态集 = [主词, ...同义] */
	forms: string[];
}

/** 受控 facet 前缀交替（正则源，两形共用） */
const FACET_ALT = [...FACETS].join("|");

/** 文件名形主段前缀：受控五词 + "-" */
const FACET_FILENAME_PREFIX = new RegExp(`^(${FACET_ALT})-`, "i");

/** frontmatter 形主段前缀：受控五词 + ":" */
const FACET_FM_PREFIX = new RegExp(`^(${FACET_ALT}):`, "i");

/** 同义分隔符：文件名形 `=` / frontmatter 形 `|`；两种都接受（S2 输出侧混形容错，如 `domain-子代理|subagent`） */
const SYN_SPLIT = /[=|]/;

/** legacy 回退：整词原样保留全形（无 facet） */
function legacy(raw: string): WordEntry {
	return { facet: null, word: raw, forms: [raw] };
}

/**
 * 解析单个词目。
 * @param origin 载体：`filename` 认 `facet-` 前缀（同义 `=`）；`frontmatter` 认 `facet:` 前缀（同义 `|`）
 * 主词/同义保留原样大小写（匹配域由调用方小写化）；不匹配该载体语法 → legacy 原样
 */
export function parseWordEntry(raw: string, origin: "filename" | "frontmatter"): WordEntry {
	const s = raw.trim();
	const m = s.match(origin === "filename" ? FACET_FILENAME_PREFIX : FACET_FM_PREFIX);
	if (!m) return legacy(s);
	const facet = m[1].toLowerCase();
	// 同义分隔跨载体容错：`=` 与 `|` 均切（文件名内不会出现 |，S2 输出里 | 必是 frontmatter 记法残留）
	const parts = s.slice(m[0].length).split(SYN_SPLIT).map((p) => p.trim()).filter(Boolean);
	const word = parts[0];
	if (!word) return legacy(s); // 空主词（如 `tech-`）→ 解析失败回退
	const synonyms: string[] = [];
	for (const syn of parts.slice(1)) {
		const sm = syn.match(FACET_FILENAME_PREFIX) ?? syn.match(FACET_FM_PREFIX);
		if (sm) {
			// 同义段带 facet 前缀：同 facet 剥前缀取词；跨 facet 同义非法 → 整词 legacy 回退
			if (sm[1].toLowerCase() !== facet) return legacy(s);
			const stripped = syn.slice(sm[0].length);
			if (stripped) synonyms.push(stripped);
		} else {
			synonyms.push(syn);
		}
	}
	return { facet, word, forms: [word, ...synonyms] };
}

/** token 形态判别：受控五词 + `-` → filename 形；受控五词 + `:` → frontmatter 形；其余 null（legacy） */
export function facetOrigin(s: string): "filename" | "frontmatter" | null {
	const lower = s.toLowerCase();
	for (const f of FACETS) {
		if (lower.startsWith(f + "-")) return "filename";
		if (lower.startsWith(f + ":")) return "frontmatter";
	}
	return null;
}
