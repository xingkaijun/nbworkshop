# 部署与迁移

> 名称:界面上叫 **NB Workbench**,网址 `https://nb.kjxing.com`。内部标识仍是 `nbworkshop`,不要改:
> kjx-auth 的应用 id(令牌 `aud`)、系统用户和 systemd 服务名、`/opt/nbworkshop`、`/etc/nbworkshop`、`/var/lib/nbworkshop`、
> 数据库文件 `nbworkshop.sqlite`、备份文件名,以及浏览器本地存储的键。环境变量前缀 `NBW_` 也不变。

## 1. 在 kjx-auth 登记应用

管理面板 → Apps → New app(或服务器上 `kjx-auth app add`):

| 项 | 值 |
|---|---|
| id | `nbworkshop`(令牌的 `aud`,创建后不能改) |
| name | NB Workbench |
| baseUrl | `https://nb.kjxing.com` |
| roles | `admin`(管理员:含薪资)、`member`(成员),按权限从高到低排列 |
| defaultRole | 留空 |

然后在 Users 页给现有 HR2 的用户开通 `nbworkshop`:HR2 的 `admin` 对应 `admin`,`member` 对应 `member`。
Auth 仓库的发布检查(`deploy/release-canary.py`)把 `nbworkshop` 当作和 HR2 一样的应用:上线后要在 canary 配置里加一行,上线前则需要待上线验收文件。具体写法见 Auth 仓库的 `docs/NBWORKSHOP-INTEGRATION.md`。nginx 站点请用 Auth 仓库里经过测试的模板(`deploy/nginx/nbworkshop.kjxing.com.example.conf`;本仓库 `deploy/nginx/nbworkshop.example.conf` 与它相同,只是 `server_name` 改成了 `nb.kjxing.com`、`client_max_body_size` 改成了 26m 以容纳 25 MB 的员工文件,Auth 仓库的模板也要同样修改):发布检查会静态检查每个反代位置都清除了 Cookie 和 Authorization。

## 2. 构建和安装

```bash
pnpm install --frozen-lockfile
pnpm build
```

把仓库放到 `/opt/nbworkshop`,创建不能登录的 `nbworkshop` 用户,复制 `deploy/` 里的三个示例到
`/etc/nbworkshop/nbworkshop.env`、`/etc/systemd/system/nbworkshop.service`、nginx 的站点目录,
按本机情况改主机名和端口,再启用服务。Cloudflare 隧道里加一条 `nb.kjxing.com → http://127.0.0.1:8081`。

首次启动会自动建库(`/var/lib/nbworkshop/nbworkshop.sqlite`,目录 0700)。

## 3. 从 HR2 和旧调配台迁移数据

先停 HR2 的写入,避免迁移后又有新改动。以下命令在服务器上用 nbworkshop 用户执行,`NBW_DATA_DIR=/var/lib/nbworkshop`。

```bash
# 员工(含合同、请假、加班、项目经历、备注、薪资、评估)、节假日、补班日。直接读 HR2 的数据库文件,员工 id 原样保留。
# --files:HR2 WebDAV 文件夹的一份拷贝(可选),用来带过来简历文件和 cont*.docx 合同模板。
node packages/api/dist/cli.mjs import-hr2 /var/lib/hr2/hr2.sqlite --files /var/lib/nbworkshop/hr2-webdav

# 旧调配台:在旧站点点 Export JSON backup,把文件传上来
node packages/api/dist/cli.mjs import-board board-backup.json

node packages/api/dist/cli.mjs check
```

- `import-hr2` 遇到任何一条不合法的记录(员工、子记录、节假日、简历或模板文件)会整体中止并列出原因,不会导入一半。库里已有员工时需要加 `--force`。
- 带 `--files` 时:员工的简历链接指向的文件如果在文件夹里,会存进 NB Workbench,链接改为站内地址;找不到的会在输出里列出,链接保持原样。文件夹里以 `cont` 开头的 `.docx` 会存为合同模板。不带 `--files` 时简历链接原样保留(仍指向 WebDAV)。
- HR2 的 WebDAV 加密备份(`employees.json` 加密版)不能直接导入;请用 HR2 的数据库文件,或先在 HR2 里导出未加密的 JSON。
- `import-board` 会把旧人员按 `hrEmployeeId`、再按姓名对应到员工;对不上的人员,其排期会被跳过并在命令输出里列出。补录员工后可以再导入一次。
- 旧看板导出后,导入到现在的看板会**整体替换**看板内容。

### 船舶资料

真实的船舶资料和 DPA 联系方式**不放进仓库**(仓库是公开的),只放在服务器上。文件格式和导入命令见 [data/README.md](data/README.md),
`data/example-particulars.json` 是一个虚构的示例。按船号匹配,先在 Ships 页录好船再导入:

```bash
node packages/api/dist/cli.mjs import-particulars /etc/nbworkshop/data/particulars.json
```

已经填过的条目不会被覆盖(加 `--overwrite` 才覆盖);库里没有的船号会列出来。导入的条目在页面上显示修改人为 "CLI import"。

## 4. 备份

```bash
node packages/api/dist/cli.mjs backup /var/lib/nbworkshop/backups
```

每天由 systemd timer 跑一次。`deploy/systemd/` 里有两个示例:

```bash
cp deploy/systemd/nbworkshop-backup.service.example /etc/systemd/system/nbworkshop-backup.service
cp deploy/systemd/nbworkshop-backup.timer.example   /etc/systemd/system/nbworkshop-backup.timer
systemctl daemon-reload
systemctl enable --now nbworkshop-backup.timer
systemctl start nbworkshop-backup        # 立即跑一次,确认备份目录里多了一个文件
```

服务每天 03:45 运行(避开 PAhub 03:30 的备份),本机保留 14 天。

**异地副本必须加密**:备份文件里含薪资。离开本机之前先加密,私钥不放在这台服务器上。例如用 [age](https://github.com/FiloSottile/age):

```bash
# 公钥 age1... 放在服务器上,私钥只保存在异地/离线
age -r age1xxxxxxxx -o nbworkshop-<时间>.sqlite.age /var/lib/nbworkshop/backups/nbworkshop-<时间>.sqlite
# 再把 .age 文件同步到异机(按 PAhub 的做法),异机同样保留 14 天
```

### 恢复演练(上线前做一次,之后每季度一次)

先在临时目录里验证备份能打开,不碰正在运行的库:

```bash
install -d -m 700 /tmp/nbw-restore
age -d -i ~/nbworkshop-backup.key -o /tmp/nbw-restore/nbworkshop.sqlite nbworkshop-<时间>.sqlite.age   # 未加密的本机备份直接 cp
chmod 600 /tmp/nbw-restore/nbworkshop.sqlite
NBW_DATA_DIR=/tmp/nbw-restore node packages/api/dist/cli.mjs check   # integrity: 'ok',人数、船数与线上一致
rm -rf /tmp/nbw-restore
```

真正需要恢复时:

```bash
systemctl stop nbworkshop
cd /var/lib/nbworkshop
mkdir -m 700 before-restore-$(date +%Y%m%d-%H%M%S) && mv nbworkshop.sqlite* before-restore-*/   # 连同 -wal、-shm 一起移走
cp backups/nbworkshop-<时间>.sqlite nbworkshop.sqlite
chown nbworkshop:nbworkshop nbworkshop.sqlite && chmod 600 nbworkshop.sqlite
sudo -u nbworkshop NBW_DATA_DIR=/var/lib/nbworkshop node /opt/nbworkshop/packages/api/dist/cli.mjs check
systemctl start nbworkshop
```

把演练日期和结果记下来。单条误改不需要整库恢复:Activity 页里员工资料、请假/合同等记录、节假日日历和船舶资料的修改都可以点
**Previous values**,看到改之前的值(身份证号、护照号只保留后四位;薪资和评估仍不记数值),照着改回去。

## 5. 第 2 期(人事)

Directory(卡片 + 员工抽屉)、Attendance(考勤表)、Yearly(年历)、Contracts(合同生成)、Payroll(工资表,仅管理员)、节假日日历都已在 NB Workbench 里,
做法与 HR2 相同。合同、请假、加班可以修改,服务器按 HR2 的规则检查(不能超出在职期间、已批准请假不能重叠、每天加班不超过 1 天)。
工资表在服务器上计算,接口只对管理员开放。HR2 的 WebDAV 同步/备份和浏览器端加密不再需要(数据在服务器上,用第 4 节的备份)。
