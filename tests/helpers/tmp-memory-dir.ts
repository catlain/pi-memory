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
		cleanup: () => fs.rmSync(tmpRoot, { recursive: true, force: true }),
	};
}
