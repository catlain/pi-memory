/**
 * Memory 写入面新工具注册（memory_edit / memory_delete / memory_rename）
 * 从 index.ts 下沉（注册模式对齐 registerMemoryHook / registerRouting），执行链在各 lib/memory-*.ts（D4）。
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "@sinclair/typebox";
import { executeMemoryDelete, type MemoryDeleteParams } from "./memory-delete";
import { executeMemoryEdit, type MemoryEditParams } from "./memory-edit";
import { executeMemoryRename, type MemoryRenameParams } from "./memory-rename";

/** L1/L2 scope 字段 schema 复用（withDefault=false 用于 toScope——默认随 scope） */
const scopeField = (description: string, withDefault = true) =>
	Type.Optional(
		Type.Union([Type.Literal("L1"), Type.Literal("L2")], {
			description,
			...(withDefault ? { default: "L2" as const } : {}),
		}),
	);

export function registerWriteTools(pi: ExtensionAPI): void {
	// ── memory_edit: 局部编辑既有记忆（oldText 唯一精确替换）────
	pi.registerTool({
		name: "memory_edit",
		label: "Memory Edit",
		description: [
			"局部编辑既有记忆文件的内容（oldText 须唯一精确命中，缺失/非唯一一律拒绝，不做模糊匹配）。",
			"目标须为 L1/L2 记忆目录内的记忆文件；索引文件 MEMORY.md 不可编辑（自动生成的索引，非记忆内容）。",
			"只改内容不改文件名，不触发索引重建（文件名未变则索引不受影响）。",
			"用于修正正文/描述行的错漏或过时表述；新建记忆用 memory_update，全量重写也用 memory_update。",
		].join("\n"),
		promptSnippet: "局部编辑记忆文件内容",
		parameters: Type.Object({
			fileName: Type.String({
				description: "目标文件名，格式 topic--kw1,kw2.md（须已存在）",
			}),
			oldText: Type.String({
				description:
					"被替换的精确原文（文件中须唯一；建议先 read 核对原文再复制粘贴）",
			}),
			newText: Type.String({ description: "替换后的新文本" }),
			scope: scopeField("目标作用域。默认 L2。"),
		}),
		async execute(_toolCallId, params: MemoryEditParams, _signal, _onUpdate, ctx) {
			// 职责链（文件名安全/存在性/唯一替换/冲突报告）下沉至 lib/memory-edit.ts（D4）
			return executeMemoryEdit(params, (ctx as any).cwd || process.cwd());
		},
	});

	// ── memory_delete: 删除记忆文件 + 索引同步 ─────────
	pi.registerTool({
		name: "memory_delete",
		label: "Memory Delete",
		description: [
			"删除记忆文件并同步重建 MEMORY.md 索引。",
			"目标须为 L1/L2 记忆目录内的记忆文件；索引文件 MEMORY.md 本身不可删除（自动生成的索引，非记忆内容）。",
		].join("\n"),
		promptSnippet: "删除记忆文件并同步索引",
		parameters: Type.Object({
			fileName: Type.String({
				description: "要删除的文件名，格式 topic--kw1,kw2.md（须已存在）",
			}),
			scope: scopeField("目标作用域。默认 L2。"),
		}),
		async execute(_toolCallId, params: MemoryDeleteParams, _signal, _onUpdate, ctx) {
			// 职责链（文件名安全/存在性/删除/rebuildIndex）下沉至 lib/memory-delete.ts（D4）
			return executeMemoryDelete(params, (ctx as any).cwd || process.cwd());
		},
	});

	// ── memory_rename: 重命名记忆文件（同层，改路由词表）──
	pi.registerTool({
		name: "memory_rename",
		label: "Memory Rename",
		description: [
			"重命名记忆文件（同层 L1→L1 / L2→L2；跨层重组请用 memory_delete + memory_update）。",
			"新文件名须为 topic--kw1,kw2.md 格式：topic 为英文短标识（非 ASCII 拒绝）；kw 最多 5 条、每条必须带受控 facet 前缀（tech-技术栈 / domain-知识领域 / entity-项目专名 / behavior-操作行为 / pitfall-坑标记），缺前缀、非法 facet 或非法字符均拒绝。",
			"文件名 kw 段是路由词表唯一真相源（ADR-045），改名即改词表。与既有文件同 topic 冲突则拒绝并提示合并或删除。",
			"索引位置：L1 索引在 agent 根 ~/.pi/agent/MEMORY.md，L2 索引在项目 .pi/memory/MEMORY.md（两层布局不同构，勿从 L2 外推 L1）；改名后索引自动同步。",
		].join("\n"),
		promptSnippet: "重命名记忆文件（同层）",
		parameters: Type.Object({
			from: Type.String({ description: "源文件名（须已存在）" }),
			to: Type.String({
				description:
					"目标文件名，格式 topic--kw1,kw2.md（须不存在且过 facet 校验）",
			}),
			scope: scopeField("from 所在作用域。默认 L2。"),
			toScope: scopeField("to 所在作用域。默认随 scope；跨层组合会被拒绝。", false),
		}),
		async execute(_toolCallId, params: MemoryRenameParams, _signal, _onUpdate, ctx) {
			// 职责链（安全校验/同层限定/facet 校验/冲突阻断/改名/rebuildIndex）下沉至 lib/memory-rename.ts（D4）
			return executeMemoryRename(params, (ctx as any).cwd || process.cwd());
		},
	});
}
