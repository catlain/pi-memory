/**
 * memory_update execute 测试共享夹具（index-memory-update*.test.ts 三文件共用）
 *
 * 拆分说明：index-memory-update.test.ts 曾 396 行（>300 拆分阈值，shepherd 🔴），
 * 按测试域拆为三份（基本写入/内容限制、索引与多文件、文件数限制+提示+冲突检测），
 * 本文件提取跨文件共享的非 mock 依赖（路径 helper / 动态 import 捕获 / 目录清理）。
 * vi.mock 不在此处——原测试用动态 import("../index") 捕获 registerTool，无需模块 mock。
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { vi } from "vitest";

/** L2 记忆目录（.pi/memory） */
export function l2Dir(cwd: string): string {
	return path.join(cwd, ".pi", "memory");
}

/** L2 索引文件路径（.pi/memory/MEMORY.md） */
export function l2Index(cwd: string): string {
	return path.join(l2Dir(cwd), "MEMORY.md");
}

/** 清空目录内容（保留目录本身）——beforeEach 用，隔离开各用例的盘面 */
export function cleanDir(dir: string): void {
	for (const e of fs.readdirSync(dir)) {
		const p = path.join(dir, e);
		if (fs.statSync(p).isDirectory()) {
			fs.rmSync(p, { recursive: true, force: true });
		} else {
			fs.unlinkSync(p);
		}
	}
}

let memoryUpdateExecute: Function | null = null;

/** 动态加载 index.ts 扩展并捕获 memory_update 的 execute 函数（模块级缓存，跨测试文件共享同一份无碍） */
export async function getMemoryUpdate(): Promise<Function> {
	if (memoryUpdateExecute) return memoryUpdateExecute!;
	const registerTool = vi.fn();
	const on = vi.fn();
	const mod = await import("../../index");
	mod.default({ registerTool, on, registerCommand: vi.fn() } as any);
	memoryUpdateExecute = registerTool.mock.calls.find(
		(c: any[]) => c[0].name === "memory_update",
	)![0].execute;
	return memoryUpdateExecute!;
}
