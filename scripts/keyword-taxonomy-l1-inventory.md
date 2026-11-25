# L1 项目特有条目盘点（keyword-taxonomy 节 5.1）

> 2026-11-30 盘点。判别标准 = D7：**该记忆的适用范围是否跨项目**——跨项目通用（工具链、pi 基础设施、编码纪律、平台知识）留 L1；catlain 项目特有（pi-atelier 群岛/仓路径/子项目判例）移 catlain L2；Quant 特有记 open_question；边界条目记 open_question 交用户裁决。
>
> **口径说明**：任务书写「L1 全部 44 个 facet 文件」，实为迁移清单 `l1_pending: 44`（当时待改名数）；L1 现存全量 = **62 个 facet 文件**（`l1_total: 62`，facet 迁移后新增 18 个记忆）。本盘点按 62 全量执行，宁缺勿错。
>
> L2 合并候选判据：与 catlain L2 现有条目语义重叠（同主题不同文件名）→ 标记后**不直接移**（重名/同主题合并是 memory_update 域，交主会话裁决）。

## 计数汇总

| 类别 | 数量 | 处置 |
|------|------|------|
| a) 跨项目通用 → 留 L1 | 43 | 不动 |
| b) catlain 特有 → 移 L2 | 10 | 本批迁移（5.2） |
| b') catlain 特有但与 L2 现有条目同主题 | 3 | 合并候选，留 L1 待主会话裁决 |
| c/d) open_question | 6 | 本批不动，交用户/主会话裁决 |
| **合计** | **62** | |

## a) 跨项目通用（留 L1，43 条）

| # | 文件 | 理由（一句话） |
|---|------|----------------|
| 1 | JS_pitfalls--tech-javascript,pitfall-buffer,pitfall-regex,pitfall-truthy.md | JS 语言级陷阱（Buffer/正则/truthy），任何 JS 项目适用 |
| 2 | agent-bash-git-commit--tech-git,tech-commit,behavior-非交互,pitfall-静默失败,tech-staged.md | agent 环境 git 提交纪律，正文自述「通用，非项目知识」 |
| 3 | arch-guard-blindspots--domain-架构防护,behavior-依赖方向检查,pitfall-职责盲区,pitfall-死代码.md | 架构防护盲区方法论（职责归属/死代码/重复类型检测），Bevy 案例仅 10 行模板建议，主体跨项目 |
| 4 | asd-ste100-writing-discipline--domain-写作纪律=technical-writing,domain-一词一义,domain-主动语态.md | 技术写作纪律（一词一义/主动语态），跨项目文档规范 |
| 5 | ask-user-cr-pollution--pitfall-CR污染,entity-ask_user_question,pitfall-流式tool-call污染,behavior-时间线取证.md | 根因在 zai/GLM 服务端流式 tool-call delta 夹带 CR，任何用 GLM 的项目可遇；排查方法论跨项目 |
| 6 | bash-dollar-swallow--tech-bash,pitfall-吞变量,tech-powershell,tech-awk.md | bash/powershell/awk shell 陷阱，平台知识 |
| 7 | biome-shared-config--tech-biome,domain-lint配置,behavior-extends共享.md | `~/.pi/agent/config/lint-base.json` 全局共享配置 + biome 2.x 通用行为陷阱 |
| 8 | cg-fork-23b-freshness--tech-code-graph,domain-freshness,domain-actor模型,behavior-快照重记.md | code-graph（全局唯一 MCP 实例）fork 维护知识，适用所有用 code-graph 的项目 |
| 9 | code_recovery--behavior-代码恢复,tech-git,domain-jsonl考古.md | git 历史 + `~/.pi/agent/sessions/` JSONL 考古恢复方法论，pi 基建 |
| 10 | codegraph-all--entity-code-graph,domain-索引,tech-junction,entity-windows,domain-子项目.md | code-graph 索引架构/诊断（junction/锁/启动窗口），全局工具链知识 |
| 11 | coding_standards--domain-编码规范,tech-git,domain-lint纪律.md | 编码规范与 lint 纪律，跨项目通用 |
| 12 | compact-trigger-key-drift--pitfall-配置漂移,domain-compact配置,behavior-模型key.md | pi 内核 compaction 配置 + 换模型 key 漂移坑，pi 基建（任何项目配 compact） |
| 13 | context-distill-design--domain-蒸馏设计,tech-distill,behavior-ephemeral-hint.md | 正文自述「从 quant L2 迁入 L1（pi 工具设计决策，非 quant 项目知识）」——既有先例判决 |
| 14 | frontend-pitfalls--domain-前端陷阱,tech-vue,tech-echarts,behavior-渲染验证.md | Vue keep-alive/ECharts 通用前端陷阱，知识表述跨项目可用 |
| 15 | git_workflow_pitfalls--tech-git,tech-stash,tech-pre-commit,tech-crlf,entity-msys2.md | git stash/pre-commit/CRLF 工作流坑，跨项目 |
| 16 | github-cn-ops--domain-国内运维,tech-github,behavior-反代下载.md | GitHub 国内网络运维（反代下载），平台/网络环境知识 |
| 17 | glm-coding-plan-endpoint--tech-glm,domain-端点配置,pitfall-余额误报.md | GLM 套餐 key/端点/模型 ID 配置知识（跨项目模型供应商层） |
| 18 | jiti_cache_reload--tech-jiti,domain-缓存=cache,tech-fscache,tech-modulecache,behavior-reload.md | jiti（pi 扩展加载器）缓存机制，全局 pi 基建 |
| 19 | kaspersky-deferred-delete--pitfall-延迟删除,domain-杀软干扰,behavior-flaky排查.md | Windows 杀软延迟删除干扰 flaky 排查，平台知识 |
| 20 | mcp_tool_traps--entity-mcp,entity-code-graph,tech-processor,tech-formatresult,pitfall-toolresult崩溃.md | MCP 工具链陷阱（mcp-lite formatter sniffing/code-graph/toolResult），全局扩展生态知识 |
| 21 | mdbook_customization--tech-mdBook,pitfall-id前缀,domain-主题定制.md | mdBook 0.4.x id 前缀/book.js 覆盖陷阱，文档工具通用知识 |
| 22 | memory-management--domain-记忆,behavior-去重,behavior-清理,pitfall-碎片化,behavior-合并.md | 记忆清理四步法（ABCD），pi-memory 全局功能的方法论 |
| 23 | memory-retrieval-archaeology--domain-记忆检索,domain-判定路由,domain-eval口径.md | 记忆路由考古：S1/S2 路由全局生效，结论适用所有项目（与 13 同理：pi 工具设计决策留 L1） |
| 24 | npm-install-scripts-esbuild--tech-npm,tech-install-scripts=postinstall,tech-esbuild,tech-vitest,tech-biome.md | npm postinstall 拦截不影响 vitest/biome 的结论，跨项目 npm 工具链 |
| 25 | openspec-opsx--entity-openspec=opsx,domain-运维,domain-审阅,domain-源码验证.md | OpenSpec/opsx 运维方法论（全局安装技能：git clean 防误删/命令名/模板入口），任何项目用 openspec 适用 |
| 26 | pi-internal-all--entity-pi,tech-compaction,tech-toolcall配对,entity-pi-ai,tech-message.md | pi 内核机制（compaction/toolcall 配对/pi-ai message），pi 基建 |
| 27 | pi-models-json-override--pitfall-配置覆盖,domain-models配置,behavior-provider.md | pi models.json 配置覆盖机制，pi 基建 |
| 28 | pi-notify-invisible--pitfall-notify不可见,domain-可观测性,behavior-审计日志.md | pi notify 可观测性，pi 基建 |
| 29 | pi-prompt-channels--domain-提示词通道,behavior-buildRules,domain-snippet.md | pi 系统提示词三通道组装机制（dist/core 源码级），pi 基建 |
| 30 | pi-skill-globalization--domain-skill,domain-全局化,behavior-override,domain-自适应路径,entity-openspec.md | pi skill 加载机制与全局化方法论，pi 基建 |
| 31 | pi-tui-response-fragment-leak--pitfall-响应碎片泄漏,tech-pi-tui,domain-输入框.md | pi TUI 响应碎片泄漏坑，pi 基建 |
| 32 | pi-upgrade-compat--domain-升级兼容,pitfall-peerDeps,behavior-路径覆盖.md | pi 升级兼容修复（全局升级事件影响所有项目） |
| 33 | pi_pitfalls--entity-pi,tech-vitest,tech-tsconfig,domain-测试,pitfall-陷阱.md | pi 扩展开发陷阱（edit 相邻行合并/jiti alias），跨项目 pi 扩展开发知识 |
| 34 | pi_sdk_events--entity-pi,tech-hook,domain-事件=events,domain-扩展,behavior-ask-user.md | pi SDK 事件类型表，pi 基础设施 |
| 35 | prompt-template-no-angle-brackets--pitfall-尖括号占位符,domain-openspec,behavior-模板规范.md | prompt/模板禁尖括号占位符规范，任何项目写 opsx prompt 适用 |
| 36 | python-heredoc-block--domain-heredoc规则,tech-shepherd,behavior-temp脚本.md | heredoc/-c 内联禁令是全局 AGENTS.md 纪律 + shepherd global:36 全项目拦截 |
| 37 | schedule-fork-collision--pitfall-fork撞车,domain-定时任务,behavior-启动类禁入.md | pi 定时任务 fork 环境与主线互不可见——pi-scheduler 机制知识，任何项目挂定时任务适用（案例虽来自 quant，知识表述跨项目可用） |
| 38 | settings扩展字段--domain-settings扩展,domain-配置迁移,behavior-命名空间.md | pi settings.json 扩展字段安全规范（pi 通用机制为主） |
| 39 | shepherd-rule-writing--entity-shepherd,domain-规则,tech-正则=regex,domain-词边界,tech-conditions.md | shepherd 规则编写 schema/正则/词边界——使用知识，任何项目写 shepherd 规则适用（区别于 L2 的 shepherd 开发判例） |
| 40 | vpn-reality-debugging--domain-VPN排障,tech-xray,pitfall-MTU故障.md | xray Reality vps 运维手册（服务器拓扑/证书/MTU），系统级网络环境知识，不绑任何项目 |
| 41 | windows-pitfalls--pitfall-Windows陷阱,behavior-rename,behavior-taskkill.md | Windows 陷阱（rename/taskkill），平台知识 |
| 42 | wsl2_terminal--tech-WSL2,tech-wezterm,pitfall-MTU.md | WSL2/WezTerm 终端环境知识，平台知识 |
| 43 | 包管理--domain-包管理,tech-uv,tech-cargo.md | uv/cargo/maturin 工具链路径与用法（系统级环境配置），跨项目 Rust/Python 构建 |

## b) catlain 特有 → 移 catlain L2（本批执行 5.2，10 条）

| # | 文件 | 理由（一句话） |
|---|------|----------------|
| 1 | feishu-gateway-impl--domain-飞书网关,behavior-话题绑定,domain-outbox.md | pi-feishu 网关架构实现（route/lifecycle/ws-keeper/outbox-drainer），群岛子项目判例 |
| 2 | feishu-ops-pitfalls--domain-飞书,tech-lark-sdk,pitfall-WS推送丢包,behavior-进程判活.md | pi-feishu 运营坑（lark-sdk/WS 丢包/进程判活），群岛子项目判例 |
| 3 | npm-file引用陷阱--tech-npm,tech-file引用,tech-node_modules,behavior-同步,entity-shared-utils.md | shared-utils file: 引用陷阱，群岛依赖管理判例 |
| 4 | pi-intercom-tsx-hoist-bug--entity-pi-intercom,pitfall-hoist,pitfall-MODULE_NOT_FOUND.md | pi-intercom 扩展 tsx hoist bug，群岛子项目判例 |
| 5 | shepherd-timing-blindspots--entity-shepherd,tech-llmjudge,domain-提醒时序,pitfall-commit短路.md | pi-shepherd llmJudge 提醒时序内部机制（f6b6d79+ 开发判例），区别于使用知识 |
| 6 | subagent-mechanism--domain-子代理=subagent,entity-pi-workflow,tech-tools白名单,pitfall-超时,domain-spawn架构.md | pi-workflow spawn 架构（ADR-011/unify-subagent-spawn），群岛子项目判例 |
| 7 | supi-lsp-tool-display冲突--pitfall-工具名冲突,entity-tool-display,tech-LSP.md | supi-lsp 与 pi-tool-display 工具名冲突裁决，群岛扩展生态判例 |
| 8 | todo-guidance-config--entity-rpiv-todo,domain-配置覆盖,pitfall-双路径副本.md | rpiv-todo 扩展 guidance 配置双路径，群岛 rpiv 系判例 |
| 9 | vitest-family-pitfalls--tech-vitest,domain-共享配置,domain-覆盖率,tech-node_modules,domain-沙箱隔离.md | 群岛 vitest 共享配置架构（`vitest.config.base.ts` 仓路径）+ 测试基建判例 |
| 10 | voice-input-windows-rewrite--domain-语音输入,tech-sherpa-onnx,behavior-audio-capture.md | voice-input 扩展 Windows 重写（audio-capture/SenseVoice），群岛子项目判例 |

## b') 合并候选（catlain 特有但 L2 已有同主题条目 → 留 L1，交主会话裁决，3 条）

| # | 文件（L1） | L2 同主题条目 | 重叠点 |
|---|------|--------------|--------|
| 1 | diagnosis-discipline--domain-诊断纪律,pitfall-误判,behavior-探针脚本,domain-客观证据.md | diagnose-empiricism--domain-诊断实证主义,pitfall-猜测先行.md | 同为诊断方法论（误判归因/实证纪律），主题高度重叠 |
| 2 | fork-dual-module-instance--pitfall-双实例,entity-rpiv-ask-user,tech-globalThis.md | rpiv-ask-user-fork--domain-程序化应答,entity-rpiv-ask-user,pitfall-fork竞态.md | 同 entity（rpiv-ask-user）同 fork 主题（双实例 vs fork 竞态） |
| 3 | pi-package-publishing--entity-pi,tech-npm,tech-bundleddependencies,tech-manifest,domain-发布.md | npm-registry-propagation-and-versioning--tech-npm,tech-publish,pitfall-registry延迟,tech-npm-update,pitfall-文档过时=agents.md过时.md | 同为 pi-atelier 包 npm 发布主题（manifest/bundledDeps vs registry 传播/版本） |

## c/d) open_question（本批不动，交用户/主会话裁决，6 条）

| # | 文件 | 归属疑点 |
|---|------|----------|
| 1 | duckdb-large-table-ops--tech-duckdb,domain-大表操作,pitfall-OOM,behavior-VACUUM.md | D7 点名边界例：正文来源 quant（6.3 亿行 factor_data + DuckLake 判例），但 duckdb 是否多项目共用待用户裁决 |
| 2 | lock-coordination--domain-锁协调,tech-DuckDB,domain-多会话,behavior-锁报备.md | 混合：多会话协作纪律（跨项目）+ DuckDB 锁细节（quant 场景），主体归属待裁决 |
| 3 | ruff-fix-reexport-swallow--pitfall-reexport吞没,tech-ruff,behavior-import.md | quant Python 工具链判例（catalog-domain-split/duckdb_manager）；知识（ruff F401 吞 re-export）有跨项目通用性，但 Python/ruff 工具链目前仅 quant 在用 |
| 4 | check-tool-docs-bugs--behavior-文档校验,pitfall-路径解析,pitfall-参数漂移.md | 正文首句「quant 项目自研的 pi 扩展 check-tool-docs」——quant 项目工具演进史 |
| 5 | font-subsetting--behavior-字体子集化,tech-fontTools,tech-Godot.md | Godot 项目特有（tools/subset_font.py/assets 路径），Godot 项目 L2 归属仓未从本会话验证 |
| 6 | godot-mcp-bridge-architecture--domain-MCP桥接,tech-Godot,behavior-headless.md | Godot MCP 三架构方案，Godot 项目 L2 归属仓未从本会话验证 |

> 说明：#5/#6 与 Quant 归位同理（任务书前置事实：D:/Project/Quant/.pi/memory/ 存在与否未验证，Quant 归位不在本批）——Godot 项目的 L2 目录归属同样无法从本会话验证，故记 open_question。
