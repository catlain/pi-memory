/**
 * Memory Tools — 记忆索引查询 + 写入面（五工具全部经 gateway）
 *
 * 提供五个工具供 AI 主动调用：
 *   - memory_index:   扫描记忆目录，返回结构化清单（从文件名解析 topic + keywords）
 *   - memory_update:  写文件 + 更新 MEMORY.md 索引（去重由 AI 判断）
 *   - memory_edit:    局部编辑既有记忆（oldText 唯一精确替换，不动文件名/索引）
 *   - memory_delete:  删除记忆文件 + 索引同步
 *   - memory_rename:  重命名记忆文件（同层）+ facet 校验 + 冲突阻断 + 索引同步
 *
 * 记忆架构：
 *   L1  ~/.pi/agent/MEMORY.md + memory/*.md   ← 跨项目通用
 *   L2  {project}/.pi/memory/MEMORY.md + *.md ← 项目主题
 *
 * 文件名格式：topic--kw1,kw2,kw3,kw4,kw5.md
 */

import * as fs from "node:fs";
import * as path from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "@sinclair/typebox";
import { registerMemoryHook } from "./lib/memory-hook";
import { auditSectionText } from "./lib/memory-dedup";
import { type MemoryEntry, scanMemoryDir } from "./lib/memory-parser";
import { executeMemoryUpdate } from "./lib/memory-update";
import { AGENT_DIR, MAX_FILE_LINES } from "./lib/types";
import { rebuildIndex } from "./lib/writer";
import { isLockTimeoutError, withIndexLock } from "./lib/write-lock";
import { registerRouting } from "./lib/routing-register";
import { registerWriteTools } from "./lib/register-write-tools";
import { getCwd } from "./lib/tool-shared";

/** 陈旧阈值（天）——天龄 ≥ STALE_DAYS 的行带 ⚠️（设计 D4；语义=维护天龄，非内容年龄；输出列头文案=「距上次写入（天）」） */
const STALE_DAYS = 90;

export default function memoryToolsExtension(pi: ExtensionAPI) {
	// ── before_agent_start: 注入记忆说明 + 索引到 systemPrompt ──
	registerMemoryHook(pi);

	// ── memory routing: 批量判定式记忆路由（拉模式，change memory-routing）──
	registerRouting(pi);

	// ── memory_index: 查询记忆清单 ──────────────────────
	pi.registerTool({
		name: "memory_index",
		label: "Memory Index",
		description: [
			"扫描并返回所有记忆文件的索引清单（L1 全局 + L2 项目）。",
			"从文件名解析 topic 和关键词，返回结构化表格。",
			"输出含「距上次写入（天）」列（距最近一次写入的整天天数，≥ 90 天标 ⚠️）与近重复审计段（同层共享关键词的文件对，只报不合）。",
			"用于：了解已有记忆、判断重复、决定是否新建文件；查陈旧记忆、找近重复候选。",
			"索引正被其他会话写入时，本次查询跳过索引重建并在输出末尾以「索引重建已跳过」行披露，查询结果不受影响。",
		].join("\n"),
		promptSnippet: "列出所有记忆文件索引",
		parameters: Type.Object({
			scope: Type.Optional(
				Type.Union(
					[Type.Literal("all"), Type.Literal("L1"), Type.Literal("L2")],
					{
						description: "扫描范围：all=全部，L1=全局，L2=项目。默认 all。",
						default: "all",
					},
				),
			),
		}),
		async execute(
			_toolCallId,
			params: { scope?: "all" | "L1" | "L2" },
			_signal,
			_onUpdate,
			ctx,
		) {
			const cwd = getCwd(ctx);
			const l1Dir = path.join(AGENT_DIR, "memory");
			const l2Dir = path.join(cwd, ".pi", "memory");
			const entries: MemoryEntry[] = [];
			const l1Entries: MemoryEntry[] = [];
			const l2Entries: MemoryEntry[] = [];

			const rebuildSkipped: string[] = [];

			if ((params.scope || "all") !== "L2") {
				l1Entries.push(...scanMemoryDir(l1Dir, "L1"));
				entries.push(...l1Entries);
				// memory_index 副作用：顺带重建索引，修复手动删文件导致的不一致。
				// 查询面 rebuildIndex 经索引锁独立入口（design D2 ②：仅索引锁）；
				// 拿锁超时 → 跳过重建并在输出末尾披露（查询结果照常——读路径不加锁，design D4 v3）
				const l1IndexPath = path.join(AGENT_DIR, "MEMORY.md");
				if (fs.existsSync(l1Dir)) {
					try {
						withIndexLock(l1IndexPath, () => rebuildIndex(l1Dir, l1IndexPath, "L1"));
					} catch (err) {
						if (!isLockTimeoutError(err)) throw err;
						rebuildSkipped.push(`L1 索引重建已跳过: ${(err as Error).message}`);
					}
				}
			}
			if ((params.scope || "all") !== "L1") {
				l2Entries.push(...scanMemoryDir(l2Dir, "L2"));
				entries.push(...l2Entries);
				// memory_index 副作用：顺带重建索引，修复手动删文件导致的不一致（同上索引锁 + 超时跳过披露）
				const l2IndexPath = path.join(cwd, ".pi", "memory", "MEMORY.md");
				if (fs.existsSync(l2Dir)) {
					try {
						withIndexLock(l2IndexPath, () => rebuildIndex(l2Dir, l2IndexPath, "L2"));
					} catch (err) {
						if (!isLockTimeoutError(err)) throw err;
						rebuildSkipped.push(`L2 索引重建已跳过: ${(err as Error).message}`);
					}
				}
			}

			if (entries.length === 0) {
				return {
					content: [{ type: "text", text: `未找到任何记忆文件。${rebuildSkipped.length > 0 ? `\n⚠️ ${rebuildSkipped.join("\n⚠️ ")}` : ""}` }],
					details: {},
				};
			}

			entries.sort((a, b) => {
				if (a.scope !== b.scope) return a.scope === "L1" ? -1 : 1;
				return a.name.localeCompare(b.name);
			});

			const lines: string[] = ["# 记忆文件索引\n"];
			let currentScope = "";
			for (const e of entries) {
				if (e.scope !== currentScope) {
					currentScope = e.scope;
					const scopeDir = e.scope === "L1" ? l1Dir : l2Dir;
					lines.push(`\n## ${e.scope} — ${scopeDir}\n`);
					lines.push("| topic | keywords | 行数 | 距上次写入（天） | 描述 |");
					lines.push("|-------|----------|------|------|------|");
				}
				const topic = e.topic || e.name;
				const kws = e.keywords.join(", ") || "";
				const lineWarning = e.lines > MAX_FILE_LINES ? " ⚠️" : "";
				let ageText = "-";
				try {
					const scopeDir = e.scope === "L1" ? l1Dir : l2Dir;
					const mtimeMs = fs.statSync(path.join(scopeDir, e.file)).mtimeMs;
					const ageDays = Math.floor((Date.now() - mtimeMs) / 86400000);
					ageText = `${ageDays}${ageDays >= STALE_DAYS ? " ⚠️" : ""}`;
				} catch {
					// 扫描后文件被删（竞态）→ 天龄不可得，显示占位符
				}
				lines.push(
					`| ${topic} | ${kws} | ${e.lines}${lineWarning} | ${ageText} | ${e.description} |`,
				);
			}

			// 近重复审计（设计 D2）：按所查层各自独立审计，只报不合
			if ((params.scope || "all") !== "L2") {
				lines.push(...auditSectionText("L1", l1Entries));
			}
			if ((params.scope || "all") !== "L1") {
				lines.push(...auditSectionText("L2", l2Entries));
			}

			// 索引重建跳过披露（动态输出末尾追加）：查询照常返回，但告知重建被跳过的层与原因
			if (rebuildSkipped.length > 0) {
				lines.push(
					"",
					`⚠️ ${rebuildSkipped.join("\n⚠️ ")}`,
					"⚠️ 索引正被其他会话写入占用，本次查询结果不受影响；下次查询将自动重建。",
				);
			}

			return {
				content: [{ type: "text", text: lines.join("\n") }],
				details: {},
			};
		},
	});

	// ── memory_update: 写文件 + 更新索引 ─────────────────
	// AI 负责：看 memory_index → 判断重复 → 决定文件名 → 调用本工具
	pi.registerTool({
		name: "memory_update",
		label: "Memory Update",
		description: fs
			.readFileSync(
				path.join(__dirname, "prompts", "update-description.md"),
				"utf-8",
			)
			.trim(),
		promptSnippet: "写入记忆文件并更新索引",
		parameters: Type.Object({
			fileName: Type.String({
				description: "目标文件名，格式 topic--kw1,kw2,kw3.md",
			}),
			content: Type.String({ description: "完整的记忆文件内容（markdown）" }),
			scope: Type.Optional(
				Type.Union([Type.Literal("L1"), Type.Literal("L2")], {
					description: "目标作用域。默认 L2。",
					default: "L2",
				}),
			),
		}),
		async execute(
			_toolCallId,
			params: { fileName: string; content: string; scope?: "L1" | "L2" },
			_signal,
			_onUpdate,
			ctx,
		) {
			// 职责链（目标解析/校验/冲突检测/落盘/消息拼装）下沉至 lib/memory-update.ts（D2）
			return executeMemoryUpdate(params, getCwd(ctx));
		},
	});

	// ── memory_edit / memory_delete / memory_rename（写入面新工具，注册下沉）──
	registerWriteTools(pi);
}
