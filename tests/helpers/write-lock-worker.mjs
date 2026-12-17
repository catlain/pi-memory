/**
 * 跨进程写工具临界区 worker（memory-write-file-lock 任务 3.8 配套，纯 node ESM 零依赖）
 *
 * 模拟「另一会话」的写工具临界区进行中：持目标锁 + 该层索引锁（锁目录形态与
 * @pi-atelier/shared-utils file-lock 载体同构——mkdir 原子性 + 新鲜 mtime，持锁
 * 态不可区分；shared-utils exports 直接映射 .ts 源码，纯 node 子进程无法 import，
 * 故以同构 mkdir/rmdir 模拟持锁——主进程侧经 vitest 加载真实的 withIndexLock）。
 *
 * 临界区时序（由主进程经信号文件驱动，无固定 sleep，无 flaky 风险面）：
 *   1. mkdir 双锁目录（取锁成功——模拟写工具入口一次取齐目标锁与索引锁）
 *   2. writeFileSync 目标文件 = 半写内容（截断态——临界区内落盘中间态）
 *   3. 轮询放行信号文件（10ms 间隔，上限 10s）
 *   4a. 收到信号：写完整内容 → rm 双锁 → exit 0
 *   4b. 超时（主进程未放行，防死锁残留）：写完整内容 → rm 双锁 → exit 2
 *
 * 用法：
 *   node write-lock-worker.mjs <targetLockDir> <indexLockDir> <targetFile> <signalFile> <halfContent> <fullContent>
 */

import * as fs from "node:fs";

const [targetLockDir, indexLockDir, targetFile, signalFile, halfContent, fullContent] =
	process.argv.slice(2);

const SIGNAL_POLL_MS = 10;
const SIGNAL_TIMEOUT_MS = 10_000;

// 取锁：mkdir 原子性（目标锁 → 索引锁，贴写工具锁序「目标 → 索引」）
fs.mkdirSync(targetLockDir);
fs.mkdirSync(indexLockDir);
// 临界区内落盘：截断态（半写中间态可被并发读者观察——design D1 v3 实测依据）
fs.writeFileSync(targetFile, halfContent, "utf-8");

const deadline = Date.now() + SIGNAL_TIMEOUT_MS;
let signaled = false;
while (Date.now() < deadline) {
	if (fs.existsSync(signalFile)) {
		signaled = true;
		break;
	}
	Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, SIGNAL_POLL_MS);
}

// 临界区完成：写完整内容（临界区内完成的最终盘面）
fs.writeFileSync(targetFile, fullContent, "utf-8");
// 放锁：rm 双锁（与 file-lock releaseLock 的 rmSync 同形态）
fs.rmSync(targetLockDir, { recursive: true, force: true });
fs.rmSync(indexLockDir, { recursive: true, force: true });

process.exit(signaled ? 0 : 2);
