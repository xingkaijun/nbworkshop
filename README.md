# NB Workshop

新造船现场团队管理:员工档案、人员调配看板、船期录入和变更记录,在一个应用里。
由 HR2 与 Shipyard Resource Board(`project_resources`)合并而来,前端沿用 nbins 的风格,登录接入 kjx-auth。

## 现在有什么(第 1 期)

| 页面 | 内容 |
|---|---|
| Board | 排期甘特、人员时间线、花名册,支持撤销、冲突检测、导出 |
| Ships | 在页面里录入项目、船号和四个里程碑(开工、进坞、出坞、交船),也可从 Excel 粘贴 |
| Directory | 员工列表和详情:资料、项目经历、备注;管理员另有薪资和评估 |
| Activity | 谁在什么时候改了什么(薪资、评估只记“有改动”,不记数值) |

还没搬过来:考勤、年度记录、工资表、合同生成(第 2 期),到期提醒等(第 3 期)。迁移完成前不要下线 HR2。

## 两级权限

由 kjx-auth 里的应用 `nbworkshop` 的角色决定:

- `admin`:可看、可改员工薪资和评估,其余都能改。
- `member`:可改其他所有信息(员工资料、排期、船期)。**拿不到薪资和评估**:它们存在单独的数据库表里,成员的接口不读这张表,成员的页面、列表、变更记录里都没有。

## 结构

```
packages/shared   类型、校验规则、权限表(前后端共用)
packages/api      Hono + node:sqlite,KJX 令牌验签,迁移,导入命令
packages/web      Vite + React + react-router,nbins 风格
e2e/              真实服务 + 假 Auth 的浏览器端到端检查
deploy/           环境变量、systemd、nginx 示例
```

数据按表存放(employees、projects、ships、assignments、audit_log 等)。员工按行带版本号,同时编辑会提示冲突;看板按整体版本号保存,冲突时让你选保留哪一边。

## 开发

需要 Node.js 22.13+(生产用 24)和 pnpm。

```bash
pnpm install
pnpm qa          # 类型检查、lint、测试、构建
pnpm e2e:server  # 另一个终端:真实服务 + 假 Auth(端口 8790)
CHROME_PATH=/path/to/chrome pnpm e2e
```

部署、Auth 登记和从 HR2 迁移数据见 [DEPLOY.md](DEPLOY.md)；按顺序执行的上线清单见 [docs/GO-LIVE.zh-CN.md](docs/GO-LIVE.zh-CN.md)。
