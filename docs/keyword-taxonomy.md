# 关键词 facet 分类（keyword-taxonomy）

> 给写记忆的 AI（`memory_update` 调用者）与写 spec keywords 的 opsx 会话。词法解析实现：`lib/word-entry.ts`；写入校验：`lib/writer.ts`。

## facet 五类（受控，封闭集）

| 类 | 语义 | 示例主词 |
|---|------|---------|
| `tech` | 技术/工具/语言/库 | duckdb、vitest、jiti |
| `domain` | 业务域/概念/工作流 | 子代理、蒸馏、群岛架构 |
| `entity` | 具体对象/系统/仓 | pi-shepherd、MEMORY.md |
| `behavior` | 行为/模式/现象 | agent-end、锁竞态 |
| `pitfall` | 陷阱/踩坑/风险 | jiti缓存、CRLF |

## 双载体语法

| 载体 | facet 前缀 | 同义分隔 | 例 |
|------|-----------|---------|----|
| **文件名** kw 段 | `facet-` | `=` | `topic--tech-duckdb=duck.md` |
| **frontmatter** keywords | `facet:` | `\|` | `keywords: ["tech:duckdb\|duck"]` |

- 主词+同义合并为一个词条（form），路由命中任一 form 即命中该词条。
- frontmatter 数组项**规范形为双引号**（YAML plain scalar 边角最少）；解析器对成对引号剥离，无引号形同样可读。
- S2 只看得到主词（词库展示形 `facet-主词`），同义词仅作直接匹配兜底——选词以主词可辨识、facet 归类正确为先。
- 同 facet 带前缀的同义（`domain-子代理=domain-sub`）解析时剥前缀容错；跨 facet（`tech-a=domain-b`）整词回退 legacy。
- `:` 与 `|` 在文件名非法（NTFS 拒绝或 ADS 静默丢）——文件名载体一律用 `-` 与 `=`。

## 写入规范（`memory_update` 校验，lib/writer.ts `checkKeywordFacets`）

- **非法 facet 拒绝**：词形如 `foo:bar` / `foo-bar`（前缀不在五类）→ 返回错误列五类，**不落盘**，改写后重试。
- **非法字符拒绝**：kw 段含 `|` 或 `:`（文件名载体）→ 错误（NTFS），改用 `=` / `-` 形。
- **缺前缀放行+警告**：全部词无 facet 前缀 → 按 legacy 格式落盘，返回文本附迁移指引（本文档语法）。
- 混合（部分受控前缀）正常写入，无警告。

## 迁移指引（存量 legacy 词）

- 存量无前缀 kw（`git,lint` 式）**永久兼容**：读侧解析为 legacy 词条（facet=null），路由照常工作，不强制迁移。
- 新写入建议全部采用 facet 前缀；改写存量文件时顺带迁移（覆盖写入会触发上述校验——存量含连字符的 legacy 词如 `code-graph` 会被视为非法 facet 前缀拒绝，此时改写为 `tech-code-graph` 或去掉连字符）。
- spec 侧（opsx）新写 keywords 一律 frontmatter 形 + 受控五类。
