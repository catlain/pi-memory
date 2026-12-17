/**
 * 写路径互斥 — 串行化行为测试（memory-write-file-lock 任务 3.1，spec R1）
 *
 * 隔离：全部用例走 L2 = {tmpRoot}/.pi/memory（真实 tmpdir 桩），
 * 不 mock fs、不触真实 L1（~/.pi/agent）与真实索引 MEMORY.md。
 *
 * 单进程约束说明：withFileLock 为同步忙等（50 × 20ms ≈ 1s），单进程事件循环内
 * 无法靠 Promise 并发构造「他人持锁中」的并行交错。spec R1 各 Scenario 的
 * THEN/AND 断言以两种确定性构造覆盖：
 * ① 顺序两次调用 — 验证「后到者以先到者写后盘面为比对源、无静默覆盖丢失」的
 *    内容层断言（同进程下后到者读到的盘面即先到者写后盘面，断言语义等价成立）；
 * ② mtime 过时残留锁 — acquireLock 的重试循环走到 stale 强删后重试成功，
 *    即「等待后成功」的确定性成功分支。
 * 真跨进程持锁的「等待中阻塞」形态由超时回执测试（write-lock-timeout.test.ts）
 * 以新鲜残留锁构造覆盖。
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { executeMemoryUpdate } from "../lib/memory-update";
import { executeMemoryEdit } from "../lib/memory-edit";
import { executeMemoryRename } from "../lib/memory-rename";
import { setupTmpMemoryDir, type TmpMemoryDir } from "./helpers/tmp-memory-dir";
import { lockDirOf, plantStaleLock } from "./helpers/write-lock-fixtures";

let env: TmpMemoryDir;

beforeEach(() => {
	env = setupTmpMemoryDir("pi-memory-wl-ser-");
});

afterEach(() => {
	env.cleanup();
});

describe("写路径串行化（spec R1）", () => {
	it("并发锚行追加串行化：两次 edit 先后追加，两条内容均存活于最终文件（挂账池场景）", async () => {
		env.createFile(
			"alpha--tech-a.md",
			"# alpha 记忆\n\n第一条结论。\n\n<!-- 锚行 FOOTER -->\n",
		);
		const anchor = "<!-- 锚行 FOOTER -->";
		const first = await executeMemoryEdit(
			{
				fileName: "alpha--tech-a.md",
				oldText: anchor,
				newText: `追加条目一。\n\n${anchor}`,
			},
			env.tmpRoot,
		);
		expect(first.content[0].text).not.toContain("❌");
		// 后到者：以先到者写后的盘面为比对源
		const second = await executeMemoryEdit(
			{
				fileName: "alpha--tech-a.md",
				oldText: anchor,
				newText: `追加条目二。\n\n${anchor}`,
			},
			env.tmpRoot,
		);
		expect(second.content[0].text).not.toContain("❌");
		const final = env.readFile("alpha--tech-a.md");
		// 两次追加均存活，无静默覆盖丢失
		expect(final).toContain("追加条目一。");
		expect(final).toContain("追加条目二。");
		// 锚行仍唯一（追加是插入不是复制）
		expect(final.split(anchor).length - 1).toBe(1);
	});

	it("等待后成功：目标锁与索引锁均为过时残留锁 → 取锁重试成功且锁目录被清理", async () => {
		env.createFile("alpha--tech-a.md", "原始内容。\n");
		const target = path.join(env.memoryDir, "alpha--tech-a.md");
		const idx = path.join(env.memoryDir, "MEMORY.md");
		plantStaleLock(lockDirOf(target));
		plantStaleLock(lockDirOf(idx));

		const result = executeMemoryUpdate(
			{ fileName: "alpha--tech-a.md", content: "覆写后内容。\n" },
			env.tmpRoot,
		);
		expect(result.content[0].text).not.toContain("❌");
		// 写入成功
		expect(fs.readFileSync(target, "utf-8")).toContain("覆写后内容");
		// 两把过时残留锁均沿取锁路径被强删（无独立后台清理）
		expect(fs.existsSync(lockDirOf(target))).toBe(false);
		expect(fs.existsSync(lockDirOf(idx))).toBe(false);
	});

	it("覆写与局部编辑交错：update 覆写保留锚行 → edit 以 update 写后盘面为比对源成功，双效果共存", async () => {
		env.createFile(
			"alpha--tech-a.md",
			"# alpha 记忆\n\n旧区块内容。\n\n<!-- 锚行 FOOTER -->\n",
		);
		// 先到者：整文件覆写（保留锚行，改其他区块）
		const upd = executeMemoryUpdate(
			{
				fileName: "alpha--tech-a.md",
				content: "# alpha 记忆\n\n新区块内容（覆写后）。\n\n<!-- 锚行 FOOTER -->\n",
			},
			env.tmpRoot,
		);
		expect(upd.content[0].text).not.toContain("❌");
		// 后到者：以锁内盘面（update 写后）为比对源替换锚行
		const edit = await executeMemoryEdit(
			{
				fileName: "alpha--tech-a.md",
				oldText: "<!-- 锚行 FOOTER -->",
				newText: "锚行上插入的编辑。\n\n<!-- 锚行 FOOTER -->",
			},
			env.tmpRoot,
		);
		expect(edit.content[0].text).not.toContain("❌");
		const final = env.readFile("alpha--tech-a.md");
		expect(final).toContain("新区块内容（覆写后）。");
		expect(final).toContain("锚行上插入的编辑。");
	});

	it("覆写与局部编辑交错：update 覆写删除锚行 → edit 锁内重跑校验拒绝，无半套用中间态", async () => {
		const afterUpdate = "# alpha 记忆\n\n覆写后已无锚行的内容。\n";
		env.createFile("alpha--tech-a.md", "# alpha 记忆\n\n<!-- 锚行 FOOTER -->\n");
		const upd = executeMemoryUpdate(
			{ fileName: "alpha--tech-a.md", content: afterUpdate },
			env.tmpRoot,
		);
		expect(upd.content[0].text).not.toContain("❌");
		// 后到者 oldText 在 update 写后盘面中不存在 → 按既有拒绝语义报错
		const edit = await executeMemoryEdit(
			{
				fileName: "alpha--tech-a.md",
				oldText: "<!-- 锚行 FOOTER -->",
				newText: "x",
			},
			env.tmpRoot,
		);
		expect(edit.content[0].text).toContain("oldText");
		expect(edit.content[0].text).toContain("未找到");
		// 拒绝后文件保持 update 写后内容，无半套用的中间态
		expect(env.readFile("alpha--tech-a.md")).toBe(afterUpdate);
	});

	it("edit 读后 rename 交错：rename 等 edit 临界区完成后执行，to 含本次编辑、from 不复活", async () => {
		env.createFile(
			"alpha--tech-a.md",
			"# alpha 记忆\n\n待替换行。\n\n<!-- 锚行 FOOTER -->\n",
		);
		// 先到者：edit 替换内容
		const edit = await executeMemoryEdit(
			{
				fileName: "alpha--tech-a.md",
				oldText: "待替换行。",
				newText: "已替换行（edit 临界区产物）。",
			},
			env.tmpRoot,
		);
		expect(edit.content[0].text).not.toContain("❌");
		// 后到者：rename 等待 edit 完成后执行（from 存在 → 锁内校验通过）
		const rename = await executeMemoryRename(
			{ from: "alpha--tech-a.md", to: "beta--tech-b.md" },
			env.tmpRoot,
		);
		expect(rename.content[0].text).not.toContain("❌");
		// to 含本次编辑内容
		expect(env.readFile("beta--tech-b.md")).toContain(
			"已替换行（edit 临界区产物）。",
		);
		// from 不复活
		expect(fs.existsSync(path.join(env.memoryDir, "alpha--tech-a.md"))).toBe(
			false,
		);
	});

	it("rename 后至对旧名发起 edit：锁内盘面校验拒绝、from 不复活、to 完整", async () => {
		env.createFile("alpha--tech-a.md", "# alpha 记忆\n\n原内容。\n");
		// 先到者：rename 迁移
		const rename = await executeMemoryRename(
			{ from: "alpha--tech-a.md", to: "beta--tech-b.md" },
			env.tmpRoot,
		);
		expect(rename.content[0].text).not.toContain("❌");
		// 后到者：对旧名 edit → 锁内重跑存在性校验拒绝
		const edit = await executeMemoryEdit(
			{ fileName: "alpha--tech-a.md", oldText: "原内容。", newText: "y" },
			env.tmpRoot,
		);
		expect(edit.content[0].text).toContain("❌ 目标不存在");
		// from 不复活（拒绝路径无文件系统回写）
		expect(fs.existsSync(path.join(env.memoryDir, "alpha--tech-a.md"))).toBe(
			false,
		);
		expect(env.readFile("beta--tech-b.md")).toContain("原内容。");
	});
});
