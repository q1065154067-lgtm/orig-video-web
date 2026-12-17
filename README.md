---
title: Orig Video Web
emoji: 🎬
colorFrom: emerald
colorTo: teal
sdk: docker
app_port: 7860
pinned: false
---

# 原视频提取站 · 无水印真原画（0 成本云端部署版）

打开浏览器即可使用的多平台无水印最高码率原视频/图集提取网站，无需下载客户端、无广告、不依赖本地电脑开机。

## 30 秒 0 元上线方式

### 方式一：Hugging Face Spaces（免费 2 核 16G 容器，推荐）
1. 登录 [Hugging Face](https://huggingface.co) → 新建 Space → SDK 选择 **Docker**（Blank）。
2. 把本仓库代码推上去（或连接 GitHub 仓库），等待 1-2 分钟构建完成，即可获得永久免费 HTTPS 网址。

### 方式二：Render Free（一键连接 GitHub）
1. 登录 [Render](https://render.com) → New + → **Blueprint**（或 Web Service）。
2. 选择本仓库，自动识别 `render.yaml` 与 `Dockerfile`，选择 **Free** 套餐部署即可。

## 可选环境变量
- `DOUYIN_COOKIE`：如果云端机房 IP 遇到抖音风控，可在平台 Secrets / Environment Variables 里填入一次抖音网页 Cookie 供全站兜底复用（也可直接在网页「高级选项」临时填入）。
