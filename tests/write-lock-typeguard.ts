/**
 * 编译期类型守卫用例（memory-write-file-lock 任务 2.1 验证条款 + 批 3a-R R2）：
 * withWriteToolLocks / withIndexLock 的临界区参数类型对返回 Promise 的函数
 * 解析为 never——传入 async 临界区函数 MUST 编译期报错
 * （design D3 v3 同步约束的机读拦截，两编排入口同一形态）。
 *
 * 非 vitest 测试文件（无 it/test 用例，vitest 不收集）：本文件的验证由
 * `npm run typecheck` 承担——若编译期拦截失效，下方 @ts-expect-error 会因
 * 「未使用的 @ts-expect-error」而令 typecheck 失败。
 */
import { withIndexLock, withWriteToolLocks } from "../lib/write-lock";

// 同步临界区：合法，T = string
const syncOk: string = withWriteToolLocks(["/tmp/a.md"], "/tmp/MEMORY.md", () => "ok");

// 返回 Promise 的临界区：编译期拦截（fn 参数类型解析为 never）
// @ts-expect-error —— async 临界区函数被类型签名拒绝（design D3 v3 同步约束机读拦截）
withWriteToolLocks(["/tmp/a.md"], "/tmp/MEMORY.md", async () => {
	await Promise.resolve();
	return "boom";
});

// 返回 Promise<void> 的 async 临界区：同样编译期拦截
// @ts-expect-error —— async 临界区函数被类型签名拒绝
withWriteToolLocks(["/tmp/a.md"], "/tmp/MEMORY.md", async () => {
	await Promise.resolve();
});

// withIndexLock 同步临界区：合法，T = string
const indexSyncOk: string = withIndexLock("/tmp/MEMORY.md", () => "ok");

// 返回 Promise 的临界区：编译期拦截（与 withWriteToolLocks 同形态的 never 拦截）
// @ts-expect-error —— withIndexLock 传入 async 临界区（design D3 v3 同步约束机读拦截）
withIndexLock("/tmp/MEMORY.md", async () => {
	await Promise.resolve();
	return "boom";
});

export { syncOk, indexSyncOk };
