# 贡献指南

感谢你愿意改进 `dsh-fish-bili-dm`。提交 Issue 或 Pull Request 前，请先确认内容不包含真实 cookie、`owner.json`、状态文件或私信原文。

## 开发环境

项目使用 Node.js 22+ 和 pnpm：

```sh
corepack enable
pnpm install
pnpm test
```

不要提交 `package-lock.json`、`yarn.lock` 或其他包管理器生成的锁文件；本仓库以 `pnpm-lock.yaml` 为准。

## 报告问题

- 缺陷和功能建议请使用仓库的 Issue 模板。
- 安全漏洞不要公开提交，请按照 [SECURITY.md](SECURITY.md) 私密报告。
- 日志和截图中的 cookie、UID、会话 ID、私信内容与本地路径应先打码。

## 提交代码

1. 从 `main` 创建简短、聚焦的分支。
2. 保持实现简洁，只修改与目标相关的内容。
3. 行为变化应附带或更新对应测试。
4. 涉及界面或插件描述时，同时更新 `locale/zh.json` 和 `locale/en.json`。
5. 提交前运行 `pnpm test`。

Pull Request 中请说明改动目的、验证方式，以及可能影响的安全边界或配置兼容性。

## 开源许可

向本项目提交贡献即表示你同意以 [MIT License](LICENSE) 授权该贡献。
