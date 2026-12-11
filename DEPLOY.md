# 部署与迁移

## 1. 在 kjx-auth 登记应用

管理面板 → Apps → New app(或服务器上 `kjx-auth app add`):

| 项 | 值 |
|---|---|
| id | `nbworkshop`(令牌的 `aud`,创建后不能改) |
| name | NB Workshop |
| baseUrl | `https://nbworkshop.kjxing.com` |
| roles | `admin`(管理员:含薪资)、`member`(成员),按权限从高到低排列 |
| defaultRole | 留空 |

然后在 Users 页给现有 HR2 的用户开通 `nbworkshop`:HR2 的 `admin` 对应 `admin`,`member` 对应 `member`。
Auth 仓库的发布检查(`deploy/release-canary.py`)把 `nbworkshop` 当作和 HR2 一样的应用:上线后要在 canary 配置里加一行,上线前则需要待上线验收文件。具体写法见 Auth 仓库的 `docs/NBWORKSHOP-INTEGRATION.md`。nginx 站点请用 Auth 仓库里经过测试的模板(`deploy/nginx/nbworkshop.kjxing.com.example.conf`,本仓库 `deploy/nginx/nbworkshop.example.conf` 是同一份):发布检查会静态检查每个反代位置都清除了 Cookie 和 Authorization。

## 2. 构建和安装

```bash
pnpm install --frozen-lockfile
pnpm build
```

把仓库放到 `/opt/nbworkshop`,创建不能登录的 `nbworkshop` 用户,复制 `deploy/` 里的三个示例到
`/etc/nbworkshop/nbworkshop.env`、`/etc/systemd/system/nbworkshop.service`、nginx 的站点目录,
按本机情况改主机名和端口,再启用服务。Cloudflare 隧道里加一条 `nbworkshop.kjxing.com → http://127.0.0.1:8081`。

首次启动会自动建库(`/var/lib/nbworkshop/nbworkshop.sqlite`,目录 0700)。

## 3. 从 HR2 和旧调配台迁移数据

先停 HR2 的写入,避免迁移后又有新改动。以下命令在服务器上用 nbworkshop 用户执行,`NBW_DATA_DIR=/var/lib/nbworkshop`。

```bash
# 员工(含薪资、评估)、节假日、补班日。直接读 HR2 的数据库文件,员工 id 原样保留。
node packages/api/dist/cli.mjs import-hr2 /var/lib/hr2/hr2.sqlite

# 旧调配台:在旧站点点 Export JSON backup,把文件传上来
node packages/api/dist/cli.mjs import-board board-backup.json

node packages/api/dist/cli.mjs check
```

- `import-hr2` 遇到任何一条不合法的记录会整体中止并列出原因,不会导入一半。库里已有员工时需要加 `--force`。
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
node packages/api/dist/cli.mjs backup /var/backups/nbworkshop
```

用 systemd timer 每天跑一次,再同步到异机。备份文件里含薪资,按同样的保密要求处理。

## 5. 暂时不能在 NB Workshop 里做的事

合同、请假、加班记录目前只能查看(服务器会拒绝修改),考勤、年度记录、工资表和合同生成还在 HR2。
