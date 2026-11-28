# 会议纪要工具

一个**单文件、纯前端**的会议纪要工具：填完会议信息，一键导出 **TXT / MD / DOCX**。不需要后端、不需要联网、不需要安装，双击 `index.html` 就能用。

所有内容只在当前浏览器里处理，不会上传到任何服务器。

![桌面端界面](test/screenshot-desktop.png)

## 快速开始

### 直接使用

1. 双击 `index.html`，或把它拖进浏览器。
2. 填写会议信息（所有「必填」完成后才能「复制」「导出」）。
3. 网页端点右上角的「复制」「导出 TXT」「导出 MD」「导出 DOCX」；移动端用底部的「复制」或「更多」。
4. 想先看效果，点「示例」。

也可以起一个静态服务器再访问，例如：

```bash
npx serve .
```

直接以 `file://` 打开同样完整可用，静态服务器不是必需的。

### 部署到网上

见下方的 [部署到 GitHub Pages](#部署到-github-pages)。

## 功能

### 会议基本信息

- **会议主题、会议时间、会议地点**：必填。时间只取日期，不记录时分；新建时默认填今天。
- **主持人、记录人**：选填，从「参会人员」中下拉选择。
  - 还没有参会人员时，下拉框置灰并显示「暂无参会人员」。
  - 增删参会人员时，下拉选项实时同步；被选中的人从参会名单移除后，对应字段自动清空。
- **参会人员**：标签式输入，必填。支持回车、逗号、顿号、分号分隔，粘贴多人会自动拆分；自动去重去空格。
- **会议类型**：选填。可选「客户交流 / 项目推进 / 内部讨论 / 其他」；选「其他」时可再填自定义类型。

### 会议主要内容

- 每条包含「标题（选填）+ 内容（必填）」。
- 可新增、删除、上移、下移；删除后 6 秒内可撤销。
- 内容为空的条目会在页面上灰字提示，导出时自动忽略。

### 后续工作安排

- 每条包含「标题（选填）、内容（必填）、负责人（选填）、截止时间（选填）」。
- 同样支持新增、删除、上移、下移和撤销。
- 内容为空的条目导出时忽略；整章没有有效条目时，导出文件里直接省略该章。

### 章节标题

- 三个章节标题（默认「会议基本信息」「会议主要内容」「后续工作安排」）可直接点击修改，最多 40 字。
- 修改后自动保存；标题旁出现「↺」时可一键恢复默认。
- 导出 TXT / MD / DOCX 时同步使用自定义标题，并统一加「一、二、三、」编号。
- 如果标题里自己写了「一、」「二．」之类的编号，导出时会自动去掉，避免出现「一、一、…」；标题留空则恢复默认标题。

### 数据与操作

- **自动保存**：输入停止约 300ms 后写入浏览器 `localStorage`，刷新或重开页面自动恢复。
- **清空**：二次确认后清空表单和本地草稿（`mmg:draft:v1`）。
- **填充示例**：已有内容时会先二次确认，示例会覆盖当前内容。
- **复制**：优先写入系统剪贴板；浏览器不支持或被拦截时，弹出可手动复制的文本框。
- **校验**：主题、时间、地点、至少一位参会人员、至少一条有效的主要内容，缺哪项高亮哪项并提示。

## 使用说明

### 填写流程

1. 填会议主题、日期、地点。
2. 添加参会人员，再选择主持人、记录人（选填）。
3. 按需选择会议类型；选「其他」时填写自定义类型。
4. 填写会议主要内容；需要跟进的事项写到「后续工作安排」。
5. 点「复制」或导出按钮。导出前会校验必填项。

### 键盘与交互

| 位置 | 按键 | 行为 |
| --- | --- | --- |
| 章节标题（一、二、三） | `Enter` | 结束编辑并保存；清空后自动恢复默认标题 |
| 会议主题 / 地点 | — | 普通输入 |
| 主持人 / 记录人 | 下拉 | 从参会人员中选择；参会人员增删后选项自动同步，选中的人被移出时自动清空 |
| 参会人员 | `Enter`、逗号、顿号、分号 | 添加标签（可一次粘贴多人，自动拆分、去重） |
| 参会人员 | `Backspace`（输入框为空时） | 删除最后一个标签 |
| 主要内容「标题」 | `Enter` | 新增下一条主要内容 |
| 主要内容「内容」 | `Enter` | 换行 |
| 主要内容「内容」 | `Ctrl / ⌘ + Enter` | 新增下一条主要内容 |
| 工作安排「标题」/「内容」 | `Enter` | 新增下一条工作安排 |

### 手机端

- 底部固定操作栏：「复制」和「更多」。
- 「更多」里是导出 TXT、导出 MD、导出 DOCX、示例、清空。

## 导出格式

### 文件名

```
会议日期_会议主题_会议纪要.<扩展名>
```

- 日期取「会议日期」，格式 `YYYYMMDD`，不是导出当天。
- 主题中的 `\ / : * ? " < > |` 等非法字符会替换成 `_`，连续下划线会合并。
- 主题最多截取 40 字；主题为空时使用「未命名会议」。
- 扩展名分别为 `.txt`、`.md`、`.docx`；「复制」不产生文件。

### TXT / 复制

「复制」的内容与 TXT 完全一致。

- UTF-8 带 BOM，Windows 记事本打开不乱码；纯文本，不含 Markdown 符号。
- 第一行是 `<会议主题>会议纪要`。
- 基本信息逐行输出，会议时间格式 `YYYY-MM-DD`；主持人、记录人、会议类型填了才输出。
- 章节之间空一行，章节标题带「一、二、三、」编号。
- 主要内容用 `1. 2. 3.` 编号：
  - 有标题：编号行写「标题：」，内容缩进 3 个空格；
  - 无标题：编号行直接写内容首行，其余行缩进 3 个空格。
- 工作安排同样编号：
  - 有标题：编号行写「标题：」，内容缩进 3 个空格；
  - 无标题：编号行直接写内容；
  - 负责人、截止时间填了才输出，各占一行、缩进 3 个空格。

### Markdown

- 大标题：`# <会议主题>会议纪要`。
- 章节：`## 一、…`、`## 二、…`、`## 三、…`。
- 基本信息用 `- **字段**：值` 列表。
- 主要内容、工作安排用 `1.` 编号；有标题时标题加粗。
- 工作安排的负责人、截止时间作为子项 `- 负责人：…`、`- 截止时间：…`。
- 多行内容用行尾反斜杠 `\` 表示硬换行，避免渲染时被合并成一段。
- 没有有效条目的章节不输出。

### DOCX（固定公文模板）

- A4 纸；页边距：上 37 mm、下 35 mm、左 28 mm、右 26 mm；全文单倍行距。
- 大标题两行：「会议主题」「会议纪要」，方正小标宋简体二号、居中、不缩进。
- 一级标题（一、二、三）方正黑体简体三号、首行缩进 2 字符。
- 正文与各条目仿宋四号、首行缩进 2 字符。
- 主要内容、工作安排中有标题的条目，标题加粗。
- 页脚居中「— 页码 —」，宋体四号。
- 没有有效条目的章节不输出。

> 方正小标宋、方正黑体属于商业字体，文档里只按名称写入样式；本机未安装时 Word 会自动替换显示。需要严格还原公文样式，请在装有这些字体的电脑上打开，或用 Word「替换字体」统一替换。

## 部署到 GitHub Pages

`index.html` 已经把 CSS、业务逻辑和 docx 库全部内联，是一个**完全静态的单文件**。GitHub Pages 只需要这个文件，不需要 Node、后端或数据库。

下面两种方式任选一种。**不要同时启用**：方式一用「分支」，方式二用「GitHub Actions」。

### 准备：把代码推到 GitHub

如果目录还不是 Git 仓库：

```bash
cd meeting-minutes-generator
node build.mjs                 # 先构建出最新的 index.html
git init
git add .
git commit -m "feat: 会议纪要工具"
git branch -M main
git remote add origin https://github.com/<你的用户名>/<仓库名>.git
git push -u origin main
```

注意：

- `index.html` 必须提交到仓库，不能写进 `.gitignore`。
- 每次改完 `src/` 下的文件，都要先执行 `node build.mjs`，再提交 `index.html`。
- 建议在仓库根目录放一个空的 `.nojekyll` 文件（文件名没有扩展名），关闭 GitHub Pages 默认的 Jekyll 处理，避免单文件 HTML 里的模板符号被误解析。
- 仓库可以是公开的；私有仓库能否使用 Pages 取决于 GitHub 账户方案。Pages 站点本身默认是公开可访问的。

### 方式一：从分支直接部署（最简单）

1. 打开仓库的 **Settings → Pages**。
2. 在 **Build and deployment** 下，把 **Source** 选为 **Deploy from a branch**。
3. **Branch** 选 `main`，目录选 **`/ (root)`**，点 **Save**。
4. 等 1–2 分钟，页面顶部会出现访问地址：

   ```
   https://<你的用户名>.github.io/<仓库名>/
   ```

   如果仓库名是 `<你的用户名>.github.io`，地址就是 `https://<你的用户名>.github.io/`。

5. 以后更新：

   ```bash
   node build.mjs
   git add -A
   git commit -m "update: 修改会议纪要"
   git push
   ```

   Pages 会自动重新发布。浏览器有缓存时，按 `Ctrl + F5`（macOS 为 `⌘ + Shift + R`）强制刷新。

这种方式要求 `index.html` 在仓库根目录。如果你把站点放在 `docs/` 目录，就把第 3 步的目录改成 **`/docs`**，并确保 `docs/index.html` 是构建后的文件。

### 方式二：GitHub Actions 自动构建

适合不想每次手动执行 `node build.mjs` 的情况：推送 `src/` 后由 Actions 构建并发布。

1. 打开 **Settings → Pages**，把 **Source** 选为 **GitHub Actions**。
2. 在仓库里新建 `.github/workflows/pages.yml`：

   ```yaml
   name: Deploy to GitHub Pages

   on:
     push:
       branches: [main]
     workflow_dispatch:

   permissions:
     contents: read
     pages: write
     id-token: write

   concurrency:
     group: pages
     cancel-in-progress: true

   jobs:
     build:
       runs-on: ubuntu-latest
       steps:
         - uses: actions/checkout@v4

         - uses: actions/setup-node@v4
           with:
             node-version: 20

         - name: Build single-file app
           run: node build.mjs

         - name: Prepare artifact
           run: |
             mkdir -p _site
             cp index.html _site/

         - uses: actions/configure-pages@v5

         - uses: actions/upload-pages-artifact@v3
           with:
             path: _site

     deploy:
       needs: build
       runs-on: ubuntu-latest
       environment:
         name: github-pages
         url: ${{ steps.deployment.outputs.page_url }}
       steps:
         - id: deployment
           uses: actions/deploy-pages@v4
   ```

3. 提交并推送：

   ```bash
   git add .github/workflows/pages.yml
   git commit -m "ci: deploy to GitHub Pages"
   git push
   ```

4. 打开仓库的 **Actions** 页，等待 `Deploy to GitHub Pages` 跑完；地址同样在 **Settings → Pages** 顶部。

说明：

- 工作流只把构建后的 `index.html` 放进发布产物，`src/`、`test/` 不会出现在 Pages 站点上（但仍在仓库里）。
- 项目没有 npm 依赖，不需要 `npm install`；`node build.mjs` 直接读取 `src/` 和 `vendor/`。
- 默认分支不是 `main` 时，同步修改 `branches: [main]`。

### 部署常见问题

- **打开是 404**：确认 Pages 已启用；确认 `index.html` 就在所选目录的根下；刚开启时等 1–2 分钟。
- **页面还是旧版本**：Pages 有 CDN 缓存，等一两分钟并强制刷新；确认推送的 `index.html` 是最新构建。
- **改了 `src/` 但线上没变**：Pages 不会替你运行 Node。要么本地 `node build.mjs` 后提交 `index.html`，要么改用方式二。
- **复制按钮没反应**：剪贴板 API 在 HTTPS 下最稳定；Pages 默认提供 HTTPS。`file://` 或旧浏览器会自动退化为手动复制框。
- **想绑自己的域名**：在 **Settings → Pages → Custom domain** 填写域名，并按 GitHub 提示配置 DNS。

## 项目结构

```text
index.html              构建产物：单文件应用（部署时真正需要的文件）
build.mjs               构建脚本：把 CSS、core、app、docx 库内联进 index.html
src/template.html       页面骨架（含内联占位符）
src/styles.css          界面样式
src/core.js             与 DOM 无关的纯逻辑：归一化、文件名、TXT / MD / DOCX
src/app.js              界面交互：表单、列表、localStorage、Toast、弹窗、导出
vendor/docx.umd.js      docx 9.16.1 浏览器 UMD 包（约 1 MB，离线内联用）
test/core.test.mjs      核心逻辑单元测试（Node，无需浏览器）
test/e2e.mjs            Edge / Chrome 无头端到端测试（CDP，无第三方依赖）
test/screenshot-*.png   端到端测试自动生成的桌面 / 手机截图
```

`index.html` 是生成文件，不要直接改；改 `src/` 后重新构建。

## 本地开发与测试

需要 Node.js 18 或更高版本来构建和运行核心逻辑测试；端到端测试使用 Node 内置 `WebSocket`，需要 Node.js 22 或更高版本。项目本身没有 npm 依赖。

```bash
node build.mjs           # src + vendor → index.html
node test/core.test.mjs  # 32 项：归一化、文件名、TXT / Markdown 结构、DOCX 生成、自定义章节标题、主持人 / 记录人
node test/e2e.mjs        # 74 项：真实浏览器里跑完整操作流程
```

- 改完 `src/` 下的文件后，执行 `node build.mjs`，再刷新 `index.html`。
- 端到端测试使用本机 Edge / Chrome 的无头模式，通过 DevTools 协议驱动真实页面，不需要 Playwright。
- 覆盖范围：必填校验、参会人员去重、主持人 / 记录人下拉联动、条目增删与排序、撤销、示例、清空、TXT / DOCX 下载、剪贴板降级、localStorage 恢复、自定义章节标题、移动端布局（底部按钮、动作面板、面板内清空只弹一层确认框）、窄屏多行输入框自动撑高、控制台报错。
- 测试会生成 `test/screenshot-desktop.png` 和 `test/screenshot-mobile.png`。

## 隐私

- 没有后端、没有统计、没有业务网络请求；docx 库已内联进页面。
- 草稿只写入本机 `localStorage` 的 `mmg:draft:v1`；点「清空」会删除该键。
- 导出的文件由浏览器在本地生成并下载，不经过服务器。
- 部署到 GitHub Pages 后，托管方会收到正常的静态资源访问请求（如 IP、User-Agent），但表单内容不会被发送。

## 兼容性

面向近两年的 Chrome / Edge / Safari / Firefox，桌面与手机浏览器（iOS Safari、Android Chrome）均可用。

- `<input type="date">` 在不支持的老浏览器里会退化为普通文本框，此时按 `YYYY-MM-DD` 手动填写即可正常导出。
- 剪贴板 API 在非安全上下文或旧浏览器中不可用时，会自动弹出手动复制框。
- DOCX 的字体依赖本机是否安装对应的中文字体。

## 已知限制

- 只保存一份草稿，不支持多场会议并行编辑。
- 没有富文本和图片；内容按纯文本逐行输出。
- DOCX 的大标题、标题、正文字体依赖本机是否安装对应中文字体。
- `index.html` 内联了 docx 库，文件约 1.1 MB；文件本身不依赖网络，可离线双击使用。
