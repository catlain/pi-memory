/**
 * 测试共享桩 — 临时记忆目录（对齐 index-memory-update.test.ts 的真实 tmpdir 模式）
 *
 * L2 = {tmpRoot}/.pi/memory（execute* 的 cwd 桩面）。L1 索引等全局 agent 根路径的隔离
 * 由 tests/setup/global-isolation.ts 的 HOME/USERPROFILE 重定向统一兜底——经本 helper
 * 跑 execute* 仍会触发 rebuildIndex 写 L1 索引，那部分写在沙箱内，不触真实全局记忆目录。
 * memory-edit / memory-delete / memory-rename 测试共用。
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

/**
 * 逐层删除的安全整树清理 — SHALL NOT 用 fs.rmSync(recursive)：Windows 上 rmSync 对
 * 直接传入的叶名含非 ASCII 字符的路径不可靠（叶名含「残留锁」等使 Node 原生崩溃
 * 0xC0000409，或返回成功但目标仍在，无异常可捕获），而 prefix 含中文时 tmpRoot 叶名
 * 含中文，旧 cleanup 会让 vitest worker 原生崩溃。目录走 rmdirSync、文件走 unlinkSync
 * （探针 .pi/tmp/mwfl-probe/rm-sync-nonascii-v4/v5.log 实证二者对全部形态可靠），
 * 不存在即返回（保留原 force 语义）；不跟随符号链接 / junction（链接本身按 unlink 处理）。
 */
function removeTreeSafe(target: string): void {
	let st: fs.Stats;
	try {
		st = fs.lstatSync(target);
	} catch (err) {
		// 原 rmSync(force: true) 只对目标不存在（ENOENT）静默，其他错误照抛
		if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
		throw err;
	}
	if (st.isSymbolicLink()) {
		fs.unlinkSync(target); // 链接/junction 本身按 unlink 处理，不跟随
		return;
	}
	if (st.isDirectory()) {
		for (const entry of fs.readdirSync(target)) {
			removeTreeSafe(path.join(target, entry));
		}
		fs.rmdirSync(target);
		return;
	}
	fs.unlinkSync(target);
}

export interface TmpMemoryDir {
	/** tmpdir 根（作为 execute* 的 cwd 桩） */
	tmpRoot: string;
	/** L2 记忆目录 {tmpRoot}/.pi/memory */
	memoryDir: string;
	/** 在 L2 记忆目录下建文件 */
	createFile: (name: string, content: string) => void;
	/** 读 L2 记忆目录下文件 */
	readFile: (name: string) => string;
	/** 清理整个 tmpdir 树 */
	cleanup: () => void;
}

export function setupTmpMemoryDir(prefix: string): TmpMemoryDir {
	const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	const memoryDir = path.join(tmpRoot, ".pi", "memory");
	fs.mkdirSync(memoryDir, { recursive: true });
	return {
		tmpRoot,
		memoryDir,
		createFile: (name, content) =>
			fs.writeFileSync(path.join(memoryDir, name), content, "utf-8"),
		readFile: (name) => fs.readFileSync(path.join(memoryDir, name), "utf-8"),
		cleanup: () => removeTreeSafe(tmpRoot),
	};
}
