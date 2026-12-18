/**
 * vitest 全局测试隔离 setup — 每个测试文件运行前重定向 HOME / USERPROFILE 到唯一沙箱。
 *
 * 背景（design Risks「既有测试触达真实 agent 根」）：岛内 lib/types.ts 的 AGENT_DIR、
 * lib/routing-state.ts 的 STATE_DIR 等常量在模块加载时经 homedir() 固化，lib/routing.ts
 * 运行时另直读 process.env.USERPROFILE —— 测试若不隔离，任何触达这些模块的用例都会
 * 读写真实 ~/.pi/agent。本 setup 在每个测试文件的模块图加载**之前**执行：
 *
 * 1. 在 os.tmpdir() 下建每文件唯一沙箱（crypto.randomUUID 命名——vitest 3.2.6 默认
 *    pool=forks，每测试文件独立子进程、process.env 按 worker 隔离；即使切 threads，
 *    worker_threads 的 process.env 默认也是每线程副本，且 uuid 保证沙箱唯一，不依赖 pid）；
 * 2. HOME 与 USERPROFILE **同时**指向沙箱（Windows homedir() 检查顺序 USERPROFILE 优先，
 *    只设 HOME 不够；lib/routing.ts 直读的是 USERPROFILE）；
 * 2b. 全局 unset 子代理桥接锚 PI_SUBAGENT_RUN_ID / PI_SUBAGENT_CHILD_AGENT——pi 子代理
 *    进程内跑 vitest 会继承它们，lib/entry-shaping.ts 的 isSubagentContext() 据此恒真、
 *    user 条目全部不入批，依赖 user 条目的用例在子代理里必红。测试进程的启动环境不应
 *    影响被测行为（与 HOME 重定向同一理由）；需要锚的用例以 vi.stubEnv 显式设置
 *    （照 tests/entry-shaping.test.ts 形态）；
 * 3. fail-closed 守卫：重定向后 os.homedir() 不在沙箱前缀下即 throw（比较前两边均经
 *    path.resolve 规范化，禁字符串拼接前缀比对——Windows 反斜杠/大小写陷阱）；
 * 4. afterAll 清理本文件沙箱，删除前守卫同款（目标不在沙箱前缀下拒绝删除）；
 *    rmSync 对树内 junction 只摘链接不穿透目标（node-windows-junction-semantics 判例），
 *    沙箱为测试自建的实体目录树，无外部链接指入。
 *
 * 隔离自检测试：tests/setup/isolation-selfcheck.test.ts（独立重算守卫口径断言
 * homedir / AGENT_DIR / STATE_DIR 均落沙箱——隔离机制自身的回归防线）。
 *
 * 落盘位置受 tsconfig include（tests 目录全量）约束（typecheck 全程可查）；零生产代码改动。
 */
import { mkdirSync, rmSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { randomUUID } from "node:crypto";
import { afterAll } from "vitest";

/** 规范化前缀比较（守卫口径单源）：child 与 parent 相等、或 child 在 parent 之下 */
function isWithin(child: string, parent: string): boolean {
	const c = path.resolve(child);
	const p = path.resolve(parent);
	const rel = path.relative(p, c);
	return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

declare global {
	// eslint-disable-next-line no-var
	var __PI_MEMORY_TEST_SANDBOX__: string | undefined;
}

const SANDBOX_TAG = "pi-memory-test-";
const sandbox = path.join(os.tmpdir(), `${SANDBOX_TAG}${randomUUID()}`);

// 1. 沙箱须先存在（后续模块把 homedir() 解析为它）
mkdirSync(sandbox, { recursive: true });

// 2. HOME 与 USERPROFILE 同时重定向（缺一即隔离失效，见头注释）
process.env.HOME = sandbox;
process.env.USERPROFILE = sandbox;

// 2b. 桥接锚全局 unset（见头注释 2b）——需要锚的用例用 vi.stubEnv 显式设置
delete process.env.PI_SUBAGENT_RUN_ID;
delete process.env.PI_SUBAGENT_CHILD_AGENT;

// 3. fail-closed 守卫：homedir() 不在沙箱前缀下 → 让整个测试文件失败（宁炸不写真实数据）
if (!isWithin(os.homedir(), sandbox)) {
	throw new Error(
		`测试隔离失效：os.homedir()=${os.homedir()} 未落在沙箱 ${path.resolve(sandbox)} 前缀下 ` +
			`(HOME=${process.env.HOME} USERPROFILE=${process.env.USERPROFILE})`,
	);
}

globalThis.__PI_MEMORY_TEST_SANDBOX__ = sandbox;

// 4. afterAll 清理本文件沙箱；删除前守卫同款——目标必须是本文件的沙箱
//（在 os.tmpdir() 下、带 pi-memory-test- 标记），否则拒绝删除
afterAll(() => {
	const target = path.resolve(sandbox);
	if (!isWithin(target, os.tmpdir()) || !path.basename(target).startsWith(SANDBOX_TAG)) {
		throw new Error(`测试隔离失效：拒绝删除非沙箱目录 ${target}`);
	}
	rmSync(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});
