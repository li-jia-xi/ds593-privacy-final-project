## Prerequisites（需要下载的东西）

1. Node.js (download from https://nodejs.org 版本要求 ≥ 20.19), 运行脚本，自带 npm
2. Docker Desktop, 用来运行数据库。第一次运行 docker compose up 时会自动下载 MongoDB 镜像。
3. Git

## Install
从仓库根目录进入 simple-erase，运行 npm install
```
cd simple-erase
npm install
```
notes: Windows PowerShell 用 npm.cmd install

## Start the database
接着上一步（现在在 simple-erase 里）
```
cd ../breezeblogs_rulekeeper
docker compose up -d mongo_db
```

notes: 第一次在新电脑上运行时，数据库是空的，需要用 Brian 的 mongodb_setup 导入数据。

结构
erase.js删除username（调用方式node erase.js userWantToDelete，这个是输入要删除的用户看是否属于数据集）
模拟删除操作node erase.js user_13 --dry-run（不会进行删除）
node erase.js user_13：真删