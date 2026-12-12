# NB Workbench

新造船现场团队管理:员工档案、人员调配看板、船期录入和变更记录,在一个应用里。
由 HR2 与 Shipyard Resource Board(`project_resources`)合并而来,前端沿用 nbins 的风格,登录接入 kjx-auth。

## 现在有什么

| 页面 | 内容 |
|---|---|
| Board | 排期甘特、人员时间线、花名册,支持撤销、冲突检测、导出 |
| Ships | 在页面里录入项目、船号和四个里程碑(开工、进坞、出坞、交船),也可从 Excel 粘贴 |
| Directory | 员工卡片、项目统计和提醒;点卡片打开员工抽屉:资料、合同、请假/加班、项目经历、备注、文件(简历、证书、扫描件等,存在服务器上,可上传多个);管理员另有薪资和评估。Alumni(离职)在 /alumni。新建员工时可自动在 kjx-auth 开登录账号,离职时申请停用(DEPLOY.md 第 6 节) |
| Attendance | 月度考勤表(点格子切换 AL/CL/SL),导出 CSV,A3 横向打印;节假日和补班日在 /hr-calendar |
| Yearly | 个人年历(12 个月、请假和加班),A4 打印 |
| Contracts | 用 Word 模板({占位符})生成合同 .docx;模板可存到服务器共用(仅管理员) |
| Payroll | 月度工资表(仅管理员,服务器计算),A3 打印 |
| Activity | 谁在什么时候改了什么,员工资料记改前改后的值(证件号只记后四位),整组替换的记录存一份旧版本;薪资、评估只记“有改动”,不记数值 |

人事页面从 HR2 移植,外观与 HR2 一致:HR2 的样式表(Tailwind + index.css + theme.css)原样放在
`packages/web/src/hr/styles`,构建时限定在 `.hr2` 之下,不影响其他页面。HR2 的功能都已在这里(对照表见
[GO-LIVE 第 12 步](docs/GO-LIVE.zh-CN.md)),目标是尽快下线 HR2:核对数据后按 GO-LIVE 第 13 步关闭。
管理员可以在 Holidays 页把全部人事数据导出为 HR2 备份格式的 JSON,`cli.mjs import-hr2 <file> --force` 可以读回。

## 两级权限

由 kjx-auth 里的应用 `nbworkshop` 的角色决定:

- `admin`:可看、可改员工薪资和评估,其余都能改。
- `member`:可改其他所有信息(员工资料、排期、船期),合同模板和工资表除外。**拿不到薪资和评估**:它们存在单独的数据库表里,成员的接口不读这张表,成员的页面、列表、变更记录里都没有。

## 结构

```
packages/shared   类型、校验规则、权限表(前后端共用)
packages/api      Hono + node:sqlite,KJX 令牌验签,迁移,导入命令
packages/web      Vite + React + react-router,nbins 风格
e2e/              真实服务 + 假 Auth 的浏览器端到端检查
deploy/           环境变量、systemd、nginx 示例
```

数据按表存放(employees、employee_records、employee_admin_records、holidays、working_days、hr_files、projects、ships、assignments、audit_log 等)。员工按行带版本号,同时编辑会提示冲突;看板按整体版本号保存,两人同时保存时服务器按行合并(不同的项目、船、排期互不影响),只有同一行被两人都改了才提示,让你选这几行保留哪一边。

## 开发

需要 Node.js 22.13+ 和 pnpm。生产和 CI(`.github/workflows/ci.yml`)都用 Node.js 24,与 PAhub 一致。

```bash
pnpm install
pnpm qa          # 类型检查、lint、测试、构建
pnpm e2e:server  # 另一个终端:真实服务 + 假 Auth(端口 8790)
CHROME_PATH=/path/to/chrome pnpm e2e
```

部署、Auth 登记和从 HR2 迁移数据见 [DEPLOY.md](DEPLOY.md)；按顺序执行的上线清单见 [docs/GO-LIVE.zh-CN.md](docs/GO-LIVE.zh-CN.md)。
