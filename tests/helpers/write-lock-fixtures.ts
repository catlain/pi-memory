/**
 * 写路径锁测试共享夹具（memory-write-file-lock §3 测试专用）
 *
 * 锁载体 = 目标文件旁落的 `${filePath}.lock` 目录（file-lock 单源）。
 * 所有夹具只在调用方传入的 tmpdir 路径下操作，不触真实 agent 根。
 */

import * as fs from "node:fs";

/** 锁目录路径 */
export const lockDirOf = (filePath: string): string => `${filePath}.lock`;

/** 预置 mtime 超过 LOCK_STALE_MS（10s）的过时残留锁目录 */
export function plantStaleLock(dir: string): void {
	fs.mkdirSync(dir, { recursive: true });
	const past = new Date(Date.now() - 11_000);
	fs.utimesSync(dir, past, past);
}

/** 预置新鲜残留锁目录（mtime = now，取锁方将按拿锁失败处置） */
export function plantFreshLock(dir: string): void {
	fs.mkdirSync(dir, { recursive: true });
	const now = new Date();
	fs.utimesSync(dir, now, now);
}
