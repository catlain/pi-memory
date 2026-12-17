/**
 * Write Lock — 记忆写路径锁编排单源（memory-write-file-lock design D2/D3/D4）
 *
 * 职责三项（design D2 v3）：
 * ① 写工具锁编排单源：目标锁序列（rename from/to 双锁按路径字典序）→ 索引锁，
 *    临界区入口一次取齐、持有至结束（memory_edit / memory_update / memory_delete /
 *    memory_rename 四工具共用，工具内不再各自 withFileLock）；
 * ② 索引锁独立入口：memory_index 查询面 rebuildIndex 副作用专用（仅索引锁）；
 * ③ 超时回执文案单源：写工具拿锁超时 → fail-closed 错误回执（含目标文件名、
 *    「其他会话正在写入」、重试建议），isError 标记见 lockTimeoutResult。
 *
 * 载体：@pi-atelier/shared-utils/file-lock（barrel 不导出、package.json exports
 * "./*" 通配放行，先例 lib/routing.ts 的 /judge 子路径导入；design D6）。
 *
 * 两条实施约束（design D3 v3，类型与运行时各守一半）：
 * - 同步约束：withFileLock 同步忙等取锁、fn 返回即放锁——临界区函数体 SHALL NOT
 *   含 await（async 临界区会在首个 await 前被放锁且运行时无报错）。编排入口
 *   withWriteToolLocks 以类型签名在编译期拒绝返回 Promise 的临界区函数
 *   （T extends PromiseLike<unknown> → never，类型用例 tests/write-lock-typeguard.ts）。
 * - 不可重入约束：acquireLock 无持有者标识，同进程对同一路径嵌套取锁必超时抛错——
 *   withWriteToolLocks 与 withIndexLock 不得嵌套使用；写工具临界区内直接调用
 *   裸 rebuildIndex（lib/writer.ts 无锁，锁职责在本编排单源）。
 */

import { withFileLock } from "@pi-atelier/shared-utils/file-lock";
import type { MemoryToolResult } from "./memory-update";

/**
 * 写工具锁编排入口（design D2 v3 ①）。
 *
 * 取锁顺序固定：目标类锁按路径字典序（多目标去重后排序，rename from/to 双锁
 * 防死锁），索引锁固定最后。一次取齐、持有至临界区结束。
 *
 * @param targetLockPaths 目标类锁路径（edit/delete/update 传单目标；
 *   rename 传 [fromPath, toPath]，内部排序去重）
 * @param indexPath 该层索引文件路径（锁键 = MEMORY.md，非 .md.lock 锁目录）
 * @param fn 同步临界区——返回 Promise 时编译期报错（never 拦截），不得含 await
 */
export function withWriteToolLocks<T>(
	targetLockPaths: readonly string[],
	indexPath: string,
	fn: () => (T extends PromiseLike<unknown> ? never : T),
): T {
	const targets = [...new Set(targetLockPaths)].sort();
	const lockPaths = [...targets, indexPath];
	const run = (i: number): T =>
		i === lockPaths.length
			? (fn as () => T)()
			: withFileLock(lockPaths[i], () => run(i + 1));
	return run(0);
}

/**
 * 索引锁独立入口（design D2 v3 ②）：memory_index 查询面 rebuildIndex 副作用
 * 专用——仅索引锁、无目标锁。查询面拿锁超时应跳过重建并在输出末尾披露
 * （isLockTimeoutError 判定），不抛给调用方。
 *
 * @param fn 同步临界区——返回 Promise 时编译期报错（never 拦截），不得含 await
 *   （design D3 v3 同步约束，与 withWriteToolLocks 同一拦截形态）
 */
export function withIndexLock<T>(
	indexPath: string,
	fn: () => (T extends PromiseLike<unknown> ? never : T),
): T {
	return withFileLock(indexPath, fn as () => T);
}

/**
 * file-lock 取锁超时判定：acquireLock 重试耗尽后抛出的既有错误
 * （消息含「无法获取文件锁」，见 @pi-atelier/shared-utils/file-lock）。
 * 非 EEXIST 的 fs 错误（如锁目录父目录缺失 ENOENT）不匹配，原样上抛。
 */
export function isLockTimeoutError(err: unknown): boolean {
	return err instanceof Error && err.message.includes("无法获取文件锁");
}

/**
 * 写工具超时回执单源（design D4）：fail-closed——不静默、不降级，
 * isError 标记工具层错误，文案含目标文件名、原因、重试建议。
 */
export function lockTimeoutResult(fileName: string): MemoryToolResult & { isError: true } {
	return {
		content: [
			{
				type: "text",
				text: `❌ 写入失败: ${fileName} — 其他会话正在写入该记忆，请稍后重试。`,
			},
		],
		details: {},
		isError: true,
	};
}
