/**
 * 锁外目录存在性预判（memory-write-file-lock 5.3/5.4；design D3 实施期增补）
 *
 * edit / delete / rename 三写工具在取锁前预判目标所在目录：不存在 → 返回既有
 * 「目标不存在 / 源文件不存在」回执（与锁内拒绝共用同一处文案构造，不复制字符串），
 * 且不创建目标目录、无 .lock 残留（拒绝发生在锁编排之前）。
 *
 * 对照口径：同文件内「目录存在而目标不存在」用例的回执（锁内校验路径）——
 * 两场景回执逐字相等即证文案单源。隔离：干净 mkdtemp / setupTmpMemoryDir，
 * L1 用例走全局隔离沙箱（AGENT_DIR 在沙箱前缀下），不触真实 agent 根。
 */

import { mkdtempSync, existsSync, mkdirSync, rmSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { executeMemoryDelete } from "../lib/memory-delete";
import { executeMemoryEdit } from "../lib/memory-edit";
import { executeMemoryRename } from "../lib/memory-rename";
import type { MemoryToolResult } from "../lib/memory-update";
import { AGENT_DIR } from "../lib/types";
import { lockDirOf } from "./helpers/write-lock-fixtures";
import { setupTmpMemoryDir, type TmpMemoryDir } from "./helpers/tmp-memory-dir";

/** 三工具共用的不存在目标名（存量测试同款 ghost 形态，resolveMemoryTarget 合法） */
const GHOST = "ghost--tech-a.md";

/** 各工具在「干净 tmpRoot（目标目录未创建）」下的 L2 调用入口（it.each 参数化表） */
const missingDirCalls: Array<{
	name: string;
	act: (root: string) => Promise<MemoryToolResult>;
}> = [
	{
		name: "memory_edit",
		act: (root) =>
			executeMemoryEdit({ fileName: GHOST, oldText: "x", newText: "y" }, root),
	},
	{
		name: "memory_delete",
		act: (root) => executeMemoryDelete({ fileName: GHOST }, root),
	},
	{
		name: "memory_rename",
		act: (root) =>
			executeMemoryRename({ from: GHOST, to: "ghost--tech-b.md" }, root),
	},
];

/** 对照场景取回执：helper 预建目标目录、目标文件不存在 → 走锁内校验路径 */
async function controlResult(
	act: (root: string) => Promise<MemoryToolResult>,
): Promise<MemoryToolResult> {
	const env: TmpMemoryDir = setupTmpMemoryDir("pi-memory-wl-ctrl-");
	try {
		return await act(env.tmpRoot);
	} finally {
		env.cleanup();
	}
}

describe("锁外目录存在性预判（目标所在目录不存在 → 既有目标不存在回执）", () => {
	it.each(missingDirCalls)(
		"$name：干净 root 下目标目录不存在 → 锁外拒绝（回执=锁内对照、目录未创建、无 .lock 残留）",
		async ({ act }) => {
			const cleanRoot = mkdtempSync(
				path.join(os.tmpdir(), "pi-memory-wl-miss-"),
			);
			try {
				// 前置：{cwd}/.pi/memory 尚不存在
				const l2Dir = path.join(cleanRoot, ".pi", "memory");
				expect(existsSync(l2Dir)).toBe(false);

				const result = await act(cleanRoot);
				const control = await controlResult(act);

				// 与「目录存在而目标不存在」的锁内拒绝回执逐字一致（文案单源）
				expect(result.content[0].text).toBe(control.content[0].text);
				// 不创建目标目录（R2：父目录不预创建）
				expect(existsSync(l2Dir)).toBe(false);
				// 无 .lock 残留（目标锁与索引锁路径均未落盘）
				expect(existsSync(lockDirOf(path.join(l2Dir, GHOST)))).toBe(false);
				expect(existsSync(lockDirOf(path.join(l2Dir, "MEMORY.md")))).toBe(
					false,
				);
			} finally {
				rmSync(cleanRoot, { recursive: true, force: true });
			}
		},
	);

	it("memory_edit：L1 记忆目录不存在 → 同一构造回执（沙箱内，不触真实 agent 根）", async () => {
		const l1Dir = path.join(AGENT_DIR, "memory");
		const call = () =>
			executeMemoryEdit(
				{ fileName: GHOST, oldText: "x", newText: "y", scope: "L1" },
				os.tmpdir(), // cwd 不参与 L1 解析
			);
		// 沙箱内 L1 目录默认不存在；先建目录取锁内对照，再删除走锁外预判
		mkdirSync(l1Dir, { recursive: true });
		try {
			const control = await call();
			rmSync(l1Dir, { recursive: true, force: true });

			const result = await call();
			expect(result.content[0].text).toBe(control.content[0].text);
			expect(result.content[0].text).toContain("❌ 目标不存在");
			// 不创建 L1 目录、无 .lock 残留
			expect(existsSync(l1Dir)).toBe(false);
			expect(existsSync(lockDirOf(path.join(l1Dir, GHOST)))).toBe(false);
		} finally {
			rmSync(l1Dir, { recursive: true, force: true });
		}
	});

	it("memory_rename：from 目录不存在 + to 未过 facet 校验 → to 的 facet 错误（预判排在 facet 校验之后）", async () => {
		const cleanRoot = mkdtempSync(
			path.join(os.tmpdir(), "pi-memory-wl-facet-"),
		);
		const env: TmpMemoryDir = setupTmpMemoryDir("pi-memory-wl-fctrl-");
		try {
			// 预判场景：干净 root（from 目录不存在）+ to 含非法 facet（`foo:bar`）
			const result = await executeMemoryRename(
				{ from: GHOST, to: "gamma--foo:bar--x.md" },
				cleanRoot,
			);
			// 对照场景：目录存在 + from 存在 + to 同样非法 facet → 锁外 facet 校验回执
			env.createFile(GHOST, "# ghost\n\n占位。\n");
			const control = await executeMemoryRename(
				{ from: GHOST, to: "gamma--foo:bar--x.md" },
				env.tmpRoot,
			);

			// 回执是 to 的 facet 错误（若预判先于 facet 校验，这里会是「源文件不存在」）
			expect(result.content[0].text).toBe(control.content[0].text);
			expect(result.content[0].text).not.toContain("❌ 源文件不存在");
			// 干净 root 下目标目录未被创建
			expect(existsSync(path.join(cleanRoot, ".pi", "memory"))).toBe(false);
		} finally {
			env.cleanup();
			rmSync(cleanRoot, { recursive: true, force: true });
		}
	});
});
