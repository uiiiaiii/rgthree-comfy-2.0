<h1 align="center">
    rgthree-comfy-2.0
    <br>
    <sub><sup><i>Making ComfyUI more comfortable!</i></sup></sub>
    <br>
</h1>
<p align="center">
    <a href="#️-版本说明">版本说明</a> &nbsp; | &nbsp; <a href="#️-重要与上游互斥不可共存">与上游互斥</a> &nbsp; | &nbsp; <a href="#-与上游的差异">与上游的差异</a> &nbsp; | &nbsp; <a href="#-安装">安装</a> &nbsp; | &nbsp; <a href="#-维护说明">维护说明</a>
</p>
<hr>

本仓库是 [rgthree-comfy](https://github.com/rgthree/rgthree-comfy) 的**分支**，目标是让 rgthree 的节点在 ComfyUI **Nodes 2.0（Vue 渲染器）** 下正常工作。

上游原版在 Nodes 2.0 下存在兼容问题，本分支针对这些问题做了修复与优化。

> **节点功能、参数说明、使用技巧等，请直接查阅上游文档：**
> - [上游仓库](https://github.com/rgthree/rgthree-comfy)
> - [上游 Wiki](https://github.com/rgthree/rgthree-comfy/wiki)
>
> 本 README 只说明**我们与上游的差异**，不重复上游已有内容。

---

# 🗓️ 版本说明

## 2.0.7（测试版）

- 优化与修复

## 2.0.6（测试版）

- **禁用节点 / 忽略节点（Fast Muter / Fast Bypasser）、禁用框 / 忽略多框（Fast Groups Muter / Fast Groups Bypasser）**：子图（Subgraph）兼容性加强

## 2.0.5（测试版）

- 修复刷新页面时偶发插件加载失败、提示「缺失节点包」的问题
- **禁用节点 / 忽略节点（Fast Muter / Fast Bypasser）、禁用框 / 忽略多框（Fast Groups Muter / Fast Groups Bypasser）**：修复切换工作流后控制器会匹配到其他工作流的节点、分组的问题，不再跨工作流
- 切换工作流时释放旧工作流的图变更监听，避免旧工作流的改动触发当前工作流刷新

## 2.0.4（测试版）

- 修复控制器显示问题
- 修复切换工作流后，分组开关列表仍沿用旧缓存
- 修复「匹配颜色」下拉框不出现 `none` 选项
- 修复分组开关在子节点内无法发现子节点外部组框问题

## 2.0.3（测试版）

- **禁用节点 / 忽略节点（Fast Muter / Fast Bypasser）、禁用框 / 忽略多框（Fast Groups Muter / Fast Groups Bypasser）**：增加子图（Subgraph）支持，开关可接入子图输入并在子图节点上操作
- **Nodes 2.0 模式**：节点右键菜单增加「RG 属性」入口，可直接设置节点属性
- 修复若干已知问题

## 2.0.2（测试版）

- **禁用节点 / 忽略节点（Fast Muter / Fast Bypasser）、禁用框 / 忽略多框（Fast Groups Muter / Fast Groups Bypasser）**：四个节点的 UI 调整，为后续功能做准备

## 2.0.1-2.0.0

- 较为稳定，之后版本引入新功能，稳定性需要测试，可能会有一些奇怪的问题，若是介意可优先使用早期未引入新功能的较稳定版本

---

# ⚠️ 重要：与上游互斥，不可共存

**本分支与上游 `rgthree-comfy` 是二选一关系，不能同时安装。**

原因不是简单的「同名」，而是两者在 ComfyUI 内部占用了**完全相同**的标识：

| 冲突点 | 本分支 | 上游原版 |
|---|---|---|
| 自定义节点目录名 | `custom_nodes/rgthree-comfy` | `custom_nodes/rgthree-comfy` |
| 前端扩展注册名 | `Comfy.RgthreeComfy` | `Comfy.RgthreeComfy` |
| 后端 API 路由 | `/rgthree/api/*` | `/rgthree/api/*` |
| 节点类型名 | `Context (rgthree)` 等 | `Context (rgthree)` 等 |
| 配置文件 | `rgthree_config.json` | `rgthree_config.json` |
| `pyproject.toml` name | `rgthree-comfy` | `rgthree-comfy` |

若两者同时存在，会出现：

- 前端扩展重复注册，后加载者覆盖前者
- 同名节点类型冲突，节点可能来自任一版本
- `/rgthree/api/*` 路由被其中一个占用
- 共享同一个 `rgthree_config.json`，配置互相覆盖

## 正确做法

**安装本分支前，先移除上游原版。**

```bash
cd ComfyUI/custom_nodes
rm -rf rgthree-comfy          # 移除上游原版
git clone https://github.com/uiiiaiii/rgthree-comfy-2.0.git rgthree-comfy
```

> 目录名保持 `rgthree-comfy` 是刻意的：ComfyUI 通过目录加载扩展，且工作流中保存的节点类型名为 `xxx (rgthree)`，改名会导致**旧工作流无法识别节点**。因此必须占用同一个目录名，二者天然互斥。

## 如何判断当前装的是哪个

- 本分支：设置面板有「RG节点」分类；右键菜单仅三项；启动日志**没有** Nodes 2.0 不兼容警告
- 上游原版：启动日志会打印提示 Nodes 2.0 兼容性的警告

---

# ✴️ 与上游的差异

> ⚠️ 以下差异**不只是界面微调**。**禁用节点 / 忽略节点的核心行为已被重写，与上游不一致**，请按本文档理解其工作方式，不要直接套用上游的使用习惯。

---

## 一、禁用节点 / 忽略节点（Fast Muter / Fast Bypasser）

### 核心行为：与上游不一致

这两个节点的**筛选与输出逻辑经过重写**，行为与上游存在实质差异：

| 项目 | 上游行为 | 本分支行为 |
|---|---|---|
| **目标来源** | 只能通过**连线**指定要控制的节点 | 支持**按属性自动匹配**：设置「匹配标题」（正则）或「匹配颜色」后，自动收集图中符合条件的节点；也可继续用连线手动指定 |
| **无匹配时** | — | **不显示任何行**（避免未设置条件时列出全部节点造成卡顿） |
| **下游输出** | 固定取第 0 个输入槽 | 按输出链接的**实际类型**匹配对应输入，修复 `LATENT` / `CONDITIONING` 类型错配报错 |
| **切换限制** | 无此功能 | 与组节点语义对齐：`default` 不限、`max one` 仅允许一个开启、`always one` 至少保留一个开启 |
| **匹配颜色** | 纯文本输入 | 改为**原生下拉多选**；存储值仍是字符串（逗号分隔），兼容旧工作流 |

**典型用法变化**：上游需要「先连线再控制」；本分支可以「不连线，只填匹配条件」，节点会自动生成开关行，可接入下游，作为切换开关使用。

### 行为细节

- 连线优先级高于属性匹配：连上线的节点总会显示
- 匹配标题使用正则语法，留空表示不按标题筛选
- 关闭「显示所有图表」时，只匹配当前图中层级的节点
- 可当做前端多个节点的切换开关，comfy官方的切换只能支持2个节点互相切换，我们可以支持更多数量的节点相互切换并接入下游使用
- 支持comfy子节点

---

## 二、禁用框 / 忽略多框（Fast Groups Muter / Bypasser）

- 保持上游行为，优化支持comfy子节点

---

## 三、刷新机制（全局调整）

上游按**固定间隔定时重算**；本分支改为**按需触发**，只在图层真正发生变化时刷新：

| 项目 | 上游 | 本分支 |
|---|---|---|
| 触发方式 | 固定间隔轮询 | 监听 LiteGraph 的 `graph.change` |
| 覆盖范围 | 全量重算 | 节点增删、连线、移动、改属性等所有图变更 |
| 无变化时 | 仍然重算 | **完全不碰 DOM** |
| 文本属性输入 | 每次按键即刷新 | 输入加防抖，停止输入后再刷新 |
| 首帧 | 渲染器类型重复判断 | 只计算一次，首帧稳定 |

**效果**：新增符合条件的节点/组会自动出现（约 40–50ms），空闲时零渲染开销。

---

## 四、节点 修复与调整

- **禁用/忽略/组节点**：修复 Nodes 2.0 下兼容问题，同时支持经典模式与 Nodes 2.0
- **右键节点属性设置**：Nodes 2.0 下增加RG属性入口，设置节点属性，经典模式保持不变。

---

## 五、设置面板

**上游**：使用自绘的配置对话框，需要单独打开一个窗口。

**本分支**：所有配置项迁入 **ComfyUI 原生设置面板**，位于「RG节点」分类下，与其他插件设置体验一致。

- 开关、数字、下拉均使用原生控件
- 修改即时生效，无需「保存」按钮
- 移除了自绘对话框与冗余入口按钮

---

## 六、右键菜单

**上游**：包含分组标题、书签列表等多个区块。

**本分支**：精简为三项：

1. 全部（节点子菜单）
2. 转换转接点
3. Star on Github

---

## 七、关于页与链接

插件内所有指向仓库的链接（关于页徽章、Star 按钮、坏链提示）均指向本仓库。

**启动日志**：移除了提示 Nodes 2.0 兼容性的警告（本分支已适配 Nodes 2.0）。

---

# 📦 安装

在 ComfyUI Manager 的「Custom Nodes Manager」中搜索 **`rgthree-comfy-2.0`**，点击 Install，重启 ComfyUI。

或手动克隆：

```
cd ComfyUI/custom_nodes
git clone https://github.com/uiiiaiii/rgthree-comfy-2.0.git
```

启动 ComfyUI 即可。

---

# 🔧 维护说明

## 源码与产物

| 目录 | 说明 |
|---|---|
| `src_web/` | TypeScript 源码，**改动请改这里** |
| `web/` | 编译产物，由 `src_web` 编译生成 |
| `py/` | Python 后端 |

## 修改源码后的编译流程

```bash
# 1. 编译 TypeScript
node node_modules/typescript/bin/tsc

# 2. 修正 import 路径（必需）
#    编译产物中的 `rgthree/...`、`scripts/...` 是裸路径，
#    浏览器无法解析，必须改写为相对路径并补 .js 后缀。
```

> ⚠️ **第 2 步不能省略。** 跳过会导致插件在前端加载失败，表现为「插件安装失效」。

## 提交约定

```bash
git add -A
git commit -m "改动说明"
git push
```

`node_modules/`、`docs/`、`rgthree_config.json`（个人配置）已在 `.gitignore` 中排除。

---

# 🙏 致谢

本项目基于 [rgthree](https://github.com/rgthree/rgthree-comfy) 的开源工作，遵循原项目 LICENSE。上游作者创造了这些优秀的节点，本分支只是为适配 Nodes 2.0 做了必要的修改。
