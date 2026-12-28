# Zakura ACP Registry

`agents/*.json` 定义适配器分发、凭据存储、登录选项和可选路由。`dist/index.json` 为兼容旧消费者的 v1 索引。`lifecycle: withdrawn` 仅保留历史声明，不参与索引或镜像构建。详见[本地验收记录](docs/audit-2026-12-29.md)和[逐项矩阵](docs/audit-2026-12-29.csv)。

## 本地检查

使用 Node.js 22 或更新版本，无需安装依赖。

```sh
node tools/sync-upstream.mjs --check
npm run build
npm test
```

`sync-upstream.mjs` 默认只报告差异，`--write` 更新可自动维护的分发。人工例外单列为 `review`。同步不自动添加或删除代理。`tools/validate.mjs` 校验完整声明，`build-index.mjs --check` 检查确定性序列化和摘要。`tools/build.mjs` 默认会推送镜像，本地调试必须显式使用 `--no-push`。

`tools/probe.mjs` 是独立的本地探针，参数为新建的私有输出目录及可选的 agent ID。它会联网构建 Linux amd64 镜像，执行第三方安装程序。仅在已获准安装目标来源时使用。运行阶段使用断网容器、匿名 HOME 和本地唯一标签，只检查 `initialize`、`session/new` 与失败重试。它不会获取凭据、授权、发送提示或发布镜像。构建日志只应存放在仓库外，探针尚未完成真实全量验收。

## UI 合约

`ui.primary` 指定初始入口。`ui.flows` 按显示顺序声明模式、动作、中文标签、步骤和字段名。`ui.status`、`ui.recovery` 提供状态和失败提示。宿主只应读取白名单字段，按纯文本渲染，在本地实现动作和敏感字段处理。设备码和订阅令牌分别限定 Codex 和 Claude Code，路由入口必须同时声明 `integration.zakuraRoute`。仅在当前会话明确返回已认证时使用 `ready`。不可从配置已保存、令牌非空、进程存在或握手成功推断已登录。

宿主可忽略新增字段。更新时请同时同步共享快照、生成 Go catalog，并验证真实设置页。不要将测试用本地索引接到发布环境。

## 账户元数据

`ui.primary` 和 `ui.flows` 描述登录入口与步骤。`auth.account.login` 只能选择宿主允许的登录流程，禁止把索引文本当成命令执行。`credential` 是私有 HOME 下的 JSON 相对路径。`identity` 指定从用户字段、ID 令牌或单个提供商条目中读取显示名称，不能用于授权。`history` 列出已知会话路径，供排查使用。宿主应按工作区、用户和配置 ID 保存完整 HOME，包括数据库及其日志。注册表中禁止写入真实用户名、凭据或会话 ID。
