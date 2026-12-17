/**
 * 真实跨进程交错回归（memory-write-file-lock 任务 3.8，spec R2 / design D1 v3、D2 v3）
 *
 * 场景（spec R2 Scenario S5 的活的进程形态）：另一会话的写工具临界区进行中
 * （持目标锁 + 该层索引锁，目标文件处于截断-重写的半写中间态——design D1 v3
 * 实测该中间态可被并发读者观察），主进程触发 rebuildIndex（经索引锁独立入口）
 * → 重建等待临界区完成后执行，全量扫描读到的是写后完整盘面，无半写内容进入
 * 索引。
 *
 * 与 3.6（预置静态锁目录）的差异：锁由活的子进程持有、锁内盘面在临界区内被
 * 改写——锁互斥 + 读面完整性的端到端证据。
 *
 * 进程协议（无固定 sleep，窗口期由主进程确认后放行——无 flaky 风险面）：
 *   worker 子进程（write-lock-worker.mjs）：mkdir 双锁 → 写半写内容 → 等放行
 *   信号 → 写完整内容 → rm 双锁 → exit 0
 *   主进程：poll 双锁出现 → poll 目标文件含半写标记（此刻锁在 worker 手里 +
 *   盘面半写，窗口期确立）→ 写放行信号 → withIndexLock(rebuildIndex + 锁内
 *   scanMemoryDir 快照)（忙等到 worker 放锁）→ await worker exit 0 → 断言。
 *
 * 锁载体保真度：worker 以与 @pi-atelier/shared-utils file-lock 同构的 mkdir/
 * rmdir 持锁（锁目录 = `${filePath}.lock` + 新鲜 mtime，持锁态不可区分；
 * shared-utils exports 直接映射 .ts 源码，纯 node 子进程无法 import——故
 * worker 手动模拟持锁，主进程侧为真实 withIndexLock + rebuildIndex）。
 *
 * 隔离：全部盘面操作限定 tmpdir（env.memoryDir），不触真实 L1（~/.pi/agent）。
 */

import { describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { rebuildIndex } from "../lib/writer";
import { scanMemoryDir } from "../lib/memory-parser";
import { withIndexLock } from "../lib/write-lock";
import { setupTmpMemoryDir, type TmpMemoryDir } from "./helpers/tmp-memory-dir";

const WORKER_PATH = fileURLToPath(new URL("./helpers/write-lock-worker.mjs", import.meta.url));

const HALF_CONTENT = "# alpha 记忆（HALF-WRITTEN 半写标记-不应进索引）";
const FULL_CONTENT = "# alpha 记忆（写后完整内容）";

/** 轮询直到 predicate 为真；超时返回 false（调用方 fail，避免误当正常通过） */
function pollUntil(predicate: () => boolean, timeoutMs: number, intervalMs = 15): boolean {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (predicate()) return true;
		Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, intervalMs);
	}
	return predicate();
}

/** 等待 worker 进程退出，返回退出码 */
function waitExit(child: ReturnType<typeof spawn>): Promise<number> {
	return new Promise((resolve, reject) => {
		child.on("exit", (code) => resolve(code ?? -1));
		child.on("error", reject);
	});
}

describe("真实跨进程交错回归（任务 3.8，spec R2）", () => {
	it("worker 子进程持锁 + 半写中间态 → rebuildIndex 等待临界区完成后执行，索引无半写内容", async () => {
		const env: TmpMemoryDir = setupTmpMemoryDir("pi-memory-wl-cp-");
		try {
			const targetPath = path.join(env.memoryDir, "alpha--tech-a.md");
			const indexPath = path.join(env.memoryDir, "MEMORY.md");
			const targetLock = targetPath + ".lock";
			const indexLock = indexPath + ".lock";
			const signalPath = path.join(env.tmpRoot, "rebuild-go.signal");
			// 初始盘面：目标文件为写前内容（worker 临界区内覆写）
			env.createFile("alpha--tech-a.md", "# alpha 记忆（写前初始内容）");

			const child = spawn(
				process.execPath,
				[WORKER_PATH, targetLock, indexLock, targetPath, signalPath, HALF_CONTENT, FULL_CONTENT],
				{ stdio: "ignore" },
			);

			// 窗口期确立协议：① worker 已持双锁 ② 目标文件已呈半写态（此刻锁在 worker 手里）
			expect(pollUntil(() => fs.existsSync(indexLock), 5_000)).toBe(true);
			expect(
				pollUntil(
					() => fs.existsSync(targetPath) && fs.readFileSync(targetPath, "utf-8").includes("HALF-WRITTEN"),
					5_000,
				),
			).toBe(true);

			// 放行：worker 将写完整内容并放锁
			fs.writeFileSync(signalPath, "go", "utf-8");

			// 主进程触发 rebuildIndex（经索引锁独立入口）——忙等到 worker 放锁后执行
			let lockInnerDisk = "";
			let snapshotDescription = "";
			withIndexLock(indexPath, () => {
				rebuildIndex(env.memoryDir, indexPath, "L2");
				// 同一临界区内的全量扫描快照（重建读面 = 锁内盘面）
				const entry = scanMemoryDir(env.memoryDir, "L2").find((e) => e.file === "alpha--tech-a.md");
				snapshotDescription = entry?.description ?? "(缺失)";
				lockInnerDisk = fs.readFileSync(targetPath, "utf-8");
			});

			// worker 正常完成全流程（退出码 0；若放行协议断裂为 2 = 超时兜底路径）
			expect(await waitExit(child)).toBe(0);
			// worker 已放双锁
			expect(fs.existsSync(targetLock)).toBe(false);
			expect(fs.existsSync(indexLock)).toBe(false);

			// 互斥生效证据：锁内盘面已是写后完整态（若互斥失效，锁内立即进入时盘面为半写态）
			expect(lockInnerDisk).toBe(FULL_CONTENT);
			expect(lockInnerDisk).not.toContain("HALF-WRITTEN");

			// 无半写内容进入索引：索引文件行集完整且不含半写标记
			const index = fs.readFileSync(indexPath, "utf-8");
			expect(index).toContain("alpha--tech-a.md");
			expect(index).not.toContain("HALF-WRITTEN");

			// 锁内 scanMemoryDir 读面：description = 写后完整标题，不含半写标记
			expect(snapshotDescription).toBe("alpha 记忆（写后完整内容）");
			expect(snapshotDescription).not.toContain("HALF-WRITTEN");
		} finally {
			env.cleanup();
		}
	});
});
