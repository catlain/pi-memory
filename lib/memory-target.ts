/**
 * Memory 目标解析 — 三新工具（memory_edit / memory_delete / memory_rename）
 * 共享的目标文件名基本面校验
 *
 * 挂 gateway 与 memory_update 同源 sanitizeFileName（memory-update.ts 既有防线）：
 * - sanitizeFileName 路径安全（拒绝分隔符 / 绝对路径 / 目录穿越）
 * - 显式拒绝 ".."（穿越语义，不依赖分隔符判定）
 * - 拒绝 MEMORY.md（索引文件非记忆文件，scanMemoryDir 同口径排除；
 *   大小写不敏感比较对齐 Windows 文件系统语义）
 *
 * error 非 null 时调用方不得继续（文件系统零变更）。
 */

import { sanitizeFileName } from "./memory-update";

export function resolveMemoryTarget(rawName: string): {
	fileName: string;
	error: string | null;
} {
	if (
		typeof rawName !== "string" ||
		rawName.trim() === "" ||
		rawName.includes("..")
	) {
		return {
			fileName: "",
			error: `❌ 文件名安全校验失败：目标须为记忆目录内的 .md 文件（拒绝路径分隔符与 ".."）：${rawName}`,
		};
	}
	const fileName = sanitizeFileName(rawName);
	if (fileName == null) {
		return {
			fileName: "",
			error: `❌ 文件名安全校验失败：目标须为记忆目录内的 .md 文件（拒绝路径分隔符与 ".."）：${rawName}`,
		};
	}
	if (fileName.toUpperCase() === "MEMORY.MD") {
		return {
			fileName,
			error:
				"❌ 索引文件 MEMORY.md 不可作为记忆文件操作（自动生成的索引，非记忆内容）",
		};
	}
	return { fileName, error: null };
}
