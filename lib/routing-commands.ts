/**
 * /memory-routing 命令注册（design D6 命令注册职责单元）：status 热读展示 / on|off 切换（off→on 拨游标到当前叶）/ N = batchChars 持久化。
 * 自 routing-register.ts 拆出（文件行数治理）：命令注册与事件钩子编排分离，依赖方向 register → commands 单向。
 */
import type { ExtensionAPI, SessionEntry } from "@earendil-works/pi-coding-agent";
import type { MemoryRouter } from "./routing";
import { loadConfig, setRoutingConfig } from "./routing";
import { cursorOf } from "./routing-state";
import { notifyWriteFailure } from "./settings-notify";

/** /memory-routing 数字参数（batchChars）合法区间（memory-routing-user-signal-refinement#2：区间判断与错误消息同引） */
const MIN_BATCH_CHARS = 200;
const MAX_BATCH_CHARS = 20000;

/** ctx → 会话条目全链（sessionManager.getBranch()）；形状不符返回 null（cast 集中单源，同 sessionSidOf 口径） */
export function branchOf(ctx: unknown): SessionEntry[] | null {
	if (typeof ctx !== "object" || ctx === null) return null;
	const sm = (ctx as { sessionManager?: { getBranch?: () => SessionEntry[] } }).sessionManager;
	return typeof sm?.getBranch === "function" ? sm.getBranch() : null;
}

/** off→on 切换拨游标到当前叶（design D5）：getBranch() 末条写入游标并持久化；空链 / 无 sessionManager 静默跳过 */
function moveCursorToLeaf(router: MemoryRouter, ctx: unknown): void {
	const branch = branchOf(ctx);
	if (!branch || branch.length === 0) return;
	router.setCursor(cursorOf(branch[branch.length - 1]));
	router.persistState();
}

/** /memory-routing 命令注册：status / on|off（off→on 拨叶）/ N=字符阈值持久化（refinement#2 区间常量同引） */
export function registerMemoryRoutingCommand(pi: ExtensionAPI, router: MemoryRouter): void {
	pi.registerCommand("memory-routing", {
		handler: async (rawArgs, ctx) => {
			const notify = (text: string) => ctx.ui.notify(text, "info");
			const sub = rawArgs.trim();
			if (sub === "" || sub === "status") {
				const c = loadConfig(process.cwd()); // 热读：显示全局层最新值（跨会话一致）
				router.setConfig(c);
				const d = router.diagnostics();
				notify(
					`memoryRouting: enabled=${c.enabled} batchChars=${c.batchChars} includeSpecs=${c.includeSpecs} ` +
						`已读=${d.readPaths} 已提示=${d.prompted}\n用法: /memory-routing [N|on|off]（N=字符阈值）`,
				);
				return;
			}
			if (sub === "on" || sub === "off") {
				const enabled = sub === "on";
				const prevEnabled = loadConfig(process.cwd()).enabled; // 热读切换前状态（off→on 判据，与 status 分支同口径）
				const { config: updated, errors } = setRoutingConfig({ enabled });
				if (errors.length > 0) {
					notifyWriteFailure(notify, "memoryRouting.enabled", errors, () => loadConfig(process.cwd()).enabled);
					return;
				}
				router.setConfig(updated);
				// off→on 切换拨游标到当前叶（design D5）：关闭期间积压不判、重开 fresh；已是 on 的重复 on 不动游标
				if (enabled && !prevEnabled) moveCursorToLeaf(router, ctx);
				notify(`✅ memoryRouting.enabled = ${updated.enabled}（已持久化 settings.json）`);
				return;
			}
			const n = Number.parseInt(sub, 10);
			if (Number.isFinite(n) && n >= MIN_BATCH_CHARS && n <= MAX_BATCH_CHARS) {
				const { config: updated, errors } = setRoutingConfig({ batchChars: n });
				if (errors.length > 0) {
					notifyWriteFailure(notify, "memoryRouting.batchChars", errors, () => loadConfig(process.cwd()).batchChars);
					return;
				}
				router.setConfig(updated); // 与 on/off 分支同通道（W4：统一走 setConfig 防御浅拷贝，不再裸赋值字段）
				notify(`✅ memoryRouting.batchChars = ${updated.batchChars}（已持久化 settings.json）`);
				return;
			}
			notify(`无效参数「${sub}」：N（${MIN_BATCH_CHARS}-${MAX_BATCH_CHARS} 字符阈值）| on | off | status`);
		},
		description: "记忆路由：查看/设置字符阈值与开关",
	});
}
