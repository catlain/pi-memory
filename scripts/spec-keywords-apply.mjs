// spec frontmatter keywords facet 化迁移工具（keyword-taxonomy 4.4）
// 用法:
//   node scripts/spec-keywords-apply.mjs [--root <项目根>] [--list <迁移清单.json>] [--dry-run]
//   --root  缺省 = 本仓上两级（catlain 根）；其他项目（如 Quant）显式传入其仓根
//   --dry-run 只校验与打印差异（并输出迁移前词表快照），不落盘
// 行为:
//   1. 清单校验：每 spec 3-7 词；每词经线上 parseWordEntry(origin=frontmatter) 须解析出受控 facet（legacy 即拒绝）；
//      词目禁含引号/逗号/方括号；spec 内主词（facet+主词，忽略大小写）不重复
//   2. 改写 openspec/specs/<capability>/spec.md 的 frontmatter keywords 为规范形 keywords: ["a", "b"]
//      （inline 行替换 / block 列表折叠 / 无 keywords 行则新增 / 无 frontmatter 则新建；其余 frontmatter 与换行风格原样保留）
//   3. 经线上 collectSpecAssets + buildVocabulary 输出词表快照（facet / legacy 计数 + spec 侧词库规模）
// 逆向恢复：git checkout -- openspec/specs/<capability>/spec.md
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const args = process.argv.slice(2);
const opt = (name, def) => {
	const i = args.indexOf(name);
	return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const ROOT = resolve(opt("--root", join(here, "..", "..")));
const LIST = resolve(opt("--list", join(here, "spec-keywords-migration-list.json")));
const DRY = args.includes("--dry-run");

// ── jiti 加载线上 lib（本地 node_modules → _sdk-link 绝对路径）；校验与快照均与线上同源，勿自造 ──
function loadTs(tsPath) {
	for (const j of ["jiti", "C:/Users/Administrator/.pi/agent/git/github.com/catlain/_sdk-link/node_modules/jiti"]) {
		try {
			return require(j)(fileURLToPath(import.meta.url))(tsPath);
		} catch {
			/* 试下一个候选 */
		}
	}
	return null;
}
const we = loadTs(join(here, "..", "lib", "word-entry.ts"));
const ac = loadTs(join(here, "..", "lib", "asset-catalog.ts"));
const kr = loadTs(join(here, "..", "lib", "keyword-routing.ts"));
if (!we || !ac || !kr) {
	console.error("jiti 加载 lib 失败（word-entry / asset-catalog / keyword-routing）");
	process.exit(1);
}

const errors = [];
const plan = [];
let raw;
try {
	raw = JSON.parse(readFileSync(LIST, "utf8"));
} catch (e) {
	console.error(`清单读取失败：${LIST}\n${e.message}`);
	process.exit(1);
}
for (const [cap, entries] of Object.entries(raw)) {
	if (cap.startsWith("_")) continue;
	if (!Array.isArray(entries) || entries.length < 3 || entries.length > 7) {
		errors.push(`${cap}: 词数须 3-7，实际 ${Array.isArray(entries) ? entries.length : "非数组"}`);
		continue;
	}
	const seen = new Set();
	for (const e of entries) {
		if (typeof e !== "string" || !e || /[",\[\]\r\n]/.test(e)) {
			errors.push(`${cap}: 词目非法（须非空且不含引号/逗号/方括号）→ ${JSON.stringify(e)}`);
			continue;
		}
		const w = we.parseWordEntry(e, "frontmatter");
		if (w.facet === null) errors.push(`${cap}: 词目未解析出受控 facet → ${e}`);
		const key = `${w.facet ?? "?"}:${(w.word ?? e).toLowerCase()}`;
		if (seen.has(key)) errors.push(`${cap}: 主词重复 → ${e}`);
		seen.add(key);
	}
	const file = join(ROOT, "openspec", "specs", cap, "spec.md");
	if (!existsSync(file)) {
		errors.push(`${cap}: spec.md 不存在 → ${file}`);
		continue;
	}
	plan.push({ cap, entries, file });
}
if (errors.length) {
	console.error(`清单校验失败 ${errors.length} 项：`);
	for (const e of errors) console.error(`  - ${e}`);
	process.exit(1);
}

/** 按「行内容 / 换行符」交替切分，改写不动其余行的换行风格 */
function rewrite(text, entries) {
	const parts = text.split(/(\r?\n)/); // 偶数索引=行内容，奇数索引=换行符
	const eol = parts[1] ?? "\n";
	const kwLine = `keywords: [${entries.map((e) => `"${e}"`).join(", ")}]`;
	if (parts[0] !== "---") {
		return { text: ["---", eol, kwLine, eol, "---", eol, eol, ...parts].join(""), action: "新建 frontmatter" };
	}
	let end = -1;
	for (let i = 2; i < parts.length; i += 2) {
		if (parts[i] === "---") {
			end = i;
			break;
		}
	}
	if (end < 0) return { text, action: "frontmatter 未闭合，跳过", skip: true };
	for (let i = 2; i < end; i += 2) {
		if (/^keywords:\s*\[/.test(parts[i])) {
			const before = parts[i];
			parts[i] = kwLine;
			return { text: parts.join(""), action: before === kwLine ? "已是规范形" : "替换 keywords 行" };
		}
	}
	for (let i = 2; i < end; i += 2) {
		if (/^keywords:\s*$/.test(parts[i])) {
			let j = i + 2;
			while (j < end && /^\s+-\s+/.test(parts[j])) j += 2;
			parts.splice(i, j - i, kwLine);
			return { text: parts.join(""), action: "block 形折叠为单行" };
		}
	}
	parts.splice(2, 0, kwLine, eol);
	return { text: parts.join(""), action: "frontmatter 内新增 keywords 行" };
}

function snapshot(label) {
	const assets = ac.collectSpecAssets(ROOT);
	let facet = 0;
	let legacy = 0;
	const legacyWords = [];
	for (const a of assets) {
		for (const k of a.kws ?? []) {
			if (we.parseWordEntry(k, "frontmatter").facet) facet++;
			else {
				legacy++;
				legacyWords.push(`${a.entry.split("/").slice(-2, -1)[0]}:${k}`);
			}
		}
	}
	console.log(`\n== ${label}：spec 资产 ${assets.length} / 词目 facet ${facet} · legacy ${legacy} / spec 侧词库 ${kr.buildVocabulary(assets).length}`);
	if (legacyWords.length) console.log(`   legacy 词：${legacyWords.join(" ")}`);
}

console.log(`root=${ROOT}\n清单=${LIST}\n模式=${DRY ? "dry-run" : "apply"}\n`);
snapshot(DRY ? "迁移前快照" : "迁移后快照");
console.log("");
let changed = 0;
for (const { cap, entries, file } of plan) {
	const text = readFileSync(file, "utf8");
	const r = rewrite(text, entries);
	if (!r.skip && r.text !== text) changed++;
	console.log(`${cap}: ${entries.length} 词 [${r.action}]`);
	if (!DRY && !r.skip && r.text !== text) writeFileSync(file, r.text);
}
console.log(`\n${DRY ? "将改动" : "已改动"} ${changed} / ${plan.length} 个 spec${DRY ? "（dry-run 未落盘）" : ""}`);
snapshot(DRY ? "迁移前快照（复核）" : "迁移后快照（复核）");
