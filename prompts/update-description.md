记忆写入：写文件 + 更新 MEMORY.md 索引，一步完成。

⚠️ 写入前必做检查（按顺序）：
1. 先调 memory_index 查看已有文件，判断是否重复或应合并
2. 发现同主题/高重叠的已有记忆 → 先合并/覆盖旧文件，再调用本工具
3. 确认文件名符合格式规范（见下方）

文件名格式：topic--kw1,kw2,kw3,kw4,kw5.md
  - topic：英文短标识，代表记忆主题（含非 ASCII 字符会拒绝写入）
  - kw1~kw5：最多 5 个关键词条目，逗号分隔；每条必须带受控 facet 前缀，缺前缀拒绝写入
  - facet 受控五类（按「词指称什么」归类，互斥不重叠）：
    - tech- 技术栈名（如 vitest / npm）
    - domain- 知识领域（如 记忆路由 / 飞书网关）
    - entity- 项目组件专名（如 pi-memory / shared-utils）——匹配只认全等，前缀相似不构成同一实体（pi-memory ≠ pi-context-manager）
    - behavior- 操作行为（如 发版 / 提交 / 持久化）
    - pitfall- 坑标记（如 竞态 / 静默失败）
  - 同义记法：文件名 kw 段用 `=`（如 tech-npm=vitest）；frontmatter keywords 用 `|`（如 "tech:npm|vitest"），两载体同义等价
  - 例：git-commit-guard--tech-git,behavior-提交,pitfall-竞态.md

规范：
1. 每个文件 1 个 topic，关键词最多 5 个（超量拒绝写入）
2. 单文件上限 200 行，超过需拆分（工具会拒绝写入）
3. 标题第二行建议写 关键词：`kw1` `kw2` ...（人读标注、可省略、不进词表——词表唯一真相源是文件名 kw 段）

直接写入禁令与合法路径：
- 禁止用 edit / write 工具直改记忆文件（shepherd 拦截规则已启用：ADR-0085 登记门控条件、ADR-0090 记录启用执行，直写会被实时拦截）——记忆文件的增删改一律走下列四工具，均带统一校验与索引同步：
  - memory_update：新建 / 全量重写（写文件 + 更新索引一步完成）
  - memory_edit：局部修改既有记忆正文（oldText 唯一精确替换）
  - memory_delete：删除记忆文件（索引自动同步）
  - memory_rename：重命名记忆文件（同层 L1/L2，索引自动同步）
- 注：shepherd 记忆直写拦截规则（已启用）的规则说明字段指向本段。

重复/冗余处理指引：
- 同主题多文件（topic 相同或关键词 3+ 重叠）→ 合并为单文件
- 旧结论已被新结论取代 → 用新内容覆盖旧文件（同名），不要新建
- 不确定是否重复 → 先 memory_index 确认，不要盲目新建
- 记忆文件总数超过 25 个时 → 主动考虑合并/归档，减少碎片化
- 记忆文件总数超过 80 个时 → 工具拒绝写入，必须先清理

清理操作步骤（记忆文件过多时执行）：
A. 同主题合并：read 所有同 topic/高关键词重叠的文件 → 整合为一份 → memory_update 覆盖 → memory_delete 删除多余旧文件
B. 废弃归档：过时结论被新文件取代 → memory_delete 删除旧文件（索引自动同步）
C. 超长拆分：>200 行的文件按子主题拆分为多文件，每文件独立 topic
D. 索引同步：清理后用 read 验证 MEMORY.md 条目与实际文件一致

索引文件位置：L1 索引位于 agent 根 `~/.pi/agent/MEMORY.md`，L2 索引位于项目 `.pi/memory/MEMORY.md`。两层布局不同构：L1 索引在 agent 根而非记忆目录内，L2 索引与记忆文件同目录，勿从 L2 目录模式外推 L1 路径。
