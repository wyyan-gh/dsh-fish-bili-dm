# dsh-fish-bili-dm

[![CI](https://github.com/wyyan-gh/dsh-fish-bili-dm/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/wyyan-gh/dsh-fish-bili-dm/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Host](https://img.shields.io/badge/Host-DSH-orange)
![Node.js](https://img.shields.io/badge/Node.js-22%20%7C%2024-5FA04E)

一个面向 [dsh-fish](https://github.com/mochi-fish/dsh-fish) 的开源 B 站私信桥插件。只做消息通道，不生成回复，不修改角色的人格、记忆和说话风格。

> 本项目是第三方社区项目，与哔哩哔哩及 dsh-fish 官方无隶属或背书关系。

## 功能

- **接收**：按「主人 / 其他互关」各自的间隔轮询 B 站私信（默认 2 分钟 / 15 分钟），把新消息投进 dsh-fish 会话。陌生人（非互关）的私信不会投递。
- **收发控制**：可在设置页独立关闭自动接收或暂停发送，也可在登录保护下立即检查一次；手动检查只读取和投递，不会发送私信。
- **发送**：注册 `bili_dm_send`、`bili_dm_list`、`bili_dm_read` 三个工具；其中 `bili_dm_send` 只允许回复已有私信往来且互关或属于主人的人。
- **桥接**：使用 dsh-fish 桥接契约的进程内路径（`dsh-fish/source` + `sessionController.prompt`），外客消息不算主人来过、不增加轮数、不触发换房。
- **防护**：查询不到关系时默认不投递（fail-closed）；限制每日投递量、单人频率与发送冷却；发送前抹掉本机路径和凭据样式文本。

## 非目标

- 不主动给陌生人发私信，`bili_dm_send` 会拒绝此类调用。
- 不生成回复内容，是否回复以及回复什么由 dsh-fish 决定。
- 不复制或记录 cookie，只读取 `~/.dsh-fish/owner.json` 中的登录态。
- 不绕过 B 站风控，也不保证未公开的 Web IM 接口永久可用。

## 环境要求

- 可运行的 dsh-fish，插件声明的 DSH 版本范围为 `^0.3.0-rc.1`。
- 已在 dsh-fish 中登录 B 站，且 `~/.dsh-fish/owner.json` 存在。
- 本地开发需要 Node.js 22 或更高版本，以及 pnpm。

## 安装

```sh
git clone https://github.com/wyyan-gh/dsh-fish-bili-dm.git
```

克隆后，在 DSH 的插件管理界面安装该目录，或使用 `plugin_manager` 的 `install_bundle` 安装。运行时由 DSH 提供 `@deepseek-ai/schemastery`。

## 配置

`cordis.patch.yml` 里的默认值：

| 配置 | 默认 | 说明 |
|---|---|---|
| `enabled` | true | 总开关 |
| `receiveEnabled` | true | 自动接收开关；关闭后停止轮询，不再自动投递新私信 |
| `sendEnabled` | true | 发送开关；关闭后暂停 `bili_dm_send`，不影响接收 |
| `showMessagePreviews` | false | 在状态快照和设置页显示私信正文预览（默认关闭） |
| `fishRoot` | `~/.dsh-fish` | dsh-fish 数据目录 |
| `ownerUid` | 空 | 主人 UID；留空时从 `owner.json` 读取 |
| `ownerPollIntervalMin` | 2 | 主人的轮询间隔（分钟） |
| `othersPollIntervalMin` | 15 | 其他互关的人的轮询间隔（分钟） |
| `pollOnStartSec` | 20 | 启动后第一次轮询的延迟（秒） |
| `maxDeliverPerDay` | 50 | 每天最多投递多少条私信 |
| `maxPerSenderPerHour` | 2 | 同一个人每小时最多投递几条 |
| `maxSendPerDay` | 10 | 她每天最多回几条 |
| `minSendIntervalSec` | 10 | 两次回复的最小间隔（秒） |
| `timeout` | 30000 | B 站接口请求超时（毫秒） |

配置由 `index.js` 导出的 `Config`（Schemastery schema）校验：类型不对或超出范围会在插件加载时报错。
也可以在设置页「B 站私信桥」里修改自动接收、发送与消息预览开关，以及 `ownerPollIntervalMin` / `othersPollIntervalMin`。保存后插件会自动重新加载；总开关 `enabled` 仍由配置文件控制。

关闭 `receiveEnabled` 只停止自动轮询和投递，手动调用 `bili_dm_list` / `bili_dm_read` 仍可读取会话；`sendEnabled=false` 只暂停发送。`enabled=false` 会覆盖以上开关，停止全部私信功能。

## 安全边界

- 只读 `~/.dsh-fish/owner.json` 里的 cookie；不复制、不写日志。
- 插件运行状态保存在 `~/.dsh-fish-bili-dm/`，与 dsh-fish 的数据目录分离。
- 状态快照默认不保存私信正文预览（`showMessagePreviews` 默认 false）；只有明确开启后，最近会话正文才会显示并写入本地 `status.json`。缺少消息键时只用哈希去重。
- 只投递主人 + 互关；查不到关系时默认不投（fail-closed）。
- 出站脱敏：本机路径、`SESSDATA`/`bili_jct` 等凭据样式会被抹掉。
- 只回已有会话，不冷发；每日与频率限额。

安全问题请按 [SECURITY.md](SECURITY.md) 私密报告。不要在 Issue、日志或截图中公开 cookie、`owner.json`、状态文件或真实私信内容。

## 开发

项目统一使用 pnpm：

```sh
corepack enable
pnpm install
pnpm test
```

`test/config.test.mjs` 在未设置 `DSH_INSTALL_DIR` 时会自动跳过；其余单元测试无需启动 DSH 即可运行。

## 限制

- B 站私信接口是 web IM 接口，未公开文档，可能随 B 站改版失效。
- 只投递文字消息；图片、表情等非文字消息暂时跳过。
- 插件需要能读到 `~/.dsh-fish/owner.json`（即大肥鱼已经登录 B 站）。

## 参与贡献

欢迎提交 Issue 和 Pull Request。请先阅读 [CONTRIBUTING.md](CONTRIBUTING.md) 与 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)。

## 许可证

本项目采用 [MIT License](LICENSE) 开源。
