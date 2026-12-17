import path from "node:path";
import { createConfig } from "../vitest.config.base";

export default createConfig({
	alias: {
		"@earendil-works/pi-coding-agent": true,
		// judge.ts 运行时依赖 pi-ai/compat：测试环境 node_modules 无 pi-ai，
		// 指向仓库顶层 _sdk-link 内的真身（与 shepherd 同源）
		"@earendil-works/pi-ai/compat": path.resolve(
			__dirname,
			"../_sdk-link/node_modules/@earendil-works/pi-ai/dist/compat.js",
		),
	},
	test: {
		globals: true,
		// 全局测试隔离：每测试文件运行前把 HOME/USERPROFILE 重定向到唯一 tmpdir 沙箱
		//（tests/setup/global-isolation.ts，含 fail-closed 守卫与 afterAll 清理）。
		// setupFiles 为新增键——createConfig 对 test 覆盖浅合并，base 的 include /
		// environment / testTimeout / coverage 原样保留。
		setupFiles: ["./tests/setup/global-isolation.ts"],
	},
});
