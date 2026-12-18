/**
 * 测试隔离自检 — global-isolation setup 自身的回归防线（tasks 5.1）。
 *
 * 独立重算守卫口径（不 import setup 文件的实现，防自证），断言：
 * ① HOME 与 USERPROFILE 同时重定向且一致；② 沙箱目录真实存在；
 * ③ os.homedir() 与沙箱一致（规范化后）；④ lib/types.ts 的 AGENT_DIR 落沙箱前缀下；
 * ⑤ lib/routing-state.ts 的 STATE_DIR 落沙箱前缀下；
 * ⑥ 子代理桥接锚 PI_SUBAGENT_RUN_ID / PI_SUBAGENT_CHILD_AGENT 已全局 unset
 *    （entry-shaping 的 isSubagentContext() 据它们滤掉 user 条目，见 global-isolation 2b）。
 *
 * ④⑤ 的意义：AGENT_DIR / STATE_DIR 在模块加载时经 homedir() 固化——它们落沙箱
 * 证明「setup 先于测试模块图执行」的时序成立，存量用例经模块常量触达的写入被隔离。
 *
 * 本文件只做内存断言与既有目录 stat，自身不写盘（0 落盘）。
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { AGENT_DIR } from "../../lib/types";
import { STATE_DIR } from "../../lib/routing-state";

/** 与 setup 守卫同口径的前缀比较（独立重算：两边经 path.resolve 规范化后再比） */
function isWithin(child: string, parent: string): boolean {
	const c = path.resolve(child);
	const p = path.resolve(parent);
	const rel = path.relative(p, c);
	return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

const sandbox = globalThis.__PI_MEMORY_TEST_SANDBOX__;

describe("测试隔离（global-isolation setup）", () => {
	it("HOME 与 USERPROFILE 同时重定向且指向同一沙箱", () => {
		expect(process.env.HOME).toBeTruthy();
		expect(process.env.USERPROFILE).toBeTruthy();
		expect(process.env.HOME).toBe(process.env.USERPROFILE);
	});

	it("沙箱目录真实存在且带隔离标记", () => {
		expect(sandbox).toBeTruthy();
		expect(path.basename(sandbox as string).startsWith("pi-memory-test-")).toBe(true);
		expect(fs.statSync(sandbox as string).isDirectory()).toBe(true);
	});

	it("os.homedir() 与沙箱一致（规范化后）", () => {
		expect(sandbox).toBeTruthy();
		expect(path.resolve(os.homedir())).toBe(path.resolve(sandbox as string));
	});

	it("AGENT_DIR（lib/types 模块加载时固化）落在沙箱前缀下", () => {
		expect(sandbox).toBeTruthy();
		expect(isWithin(AGENT_DIR, sandbox as string)).toBe(true);
	});

	it("STATE_DIR（lib/routing-state 模块加载时固化）落在沙箱前缀下", () => {
		expect(sandbox).toBeTruthy();
		expect(isWithin(STATE_DIR, sandbox as string)).toBe(true);
	});

	it("子代理桥接锚 PI_SUBAGENT_RUN_ID / PI_SUBAGENT_CHILD_AGENT 已全局 unset", () => {
		expect(process.env.PI_SUBAGENT_RUN_ID).toBeUndefined();
		expect(process.env.PI_SUBAGENT_CHILD_AGENT).toBeUndefined();
	});
});
