# 素材归属（大肥鱼桌宠动画）

本目录的 5 段透明视频 `dafeiyu-{idle,work,done,blocked,think}.webm` 改作自 **dsh-pet**（吃白饭的蓝色大肥鱼）0.7.0 内置的蓝毛小女仆（大肥鱼 / 鲸鱼娘）桌宠动画：从本机 `dsh-pet` 的 `resources/app.asar` 内 `assets/webm/` 取出 5 段（待机呼吸休闲、忙碌点按、雀跃庆祝、垂头叹气冒汗、思考冒泡），用 ffmpeg 裁剪为 160x165、保持 24fps，重编码为无音轨的 VP9（yuva420p 编码 + ALPHA_MODE=1 透明，CRF 36）。

- 上游项目：https://github.com/PC2005-cloud/dsh-pet （二创公开渠道须附此地址）
- 署名：原动画/提示词/源视频来自 **dsh-pet**（https://github.com/PC2005-cloud/dsh-pet）
- 形象出处：宠物形象为社区二创的 DeepSeek「大肥鱼」（鲸鱼娘），**非 DeepSeek 官方形象**；原型「溟月」出自 B 站 [@上善无形](https://space.bilibili.com/4456176)，DeepSeek 版设计出自 B 站 [@ZipZipPipe](https://space.bilibili.com/4168597)
- 形象授权：[CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/deed.zh-hans)（署名 · 非商业 · 相同方式共享）；声明原文：https://www.bilibili.com/opus/1247156596114456581 。**不得用于商业用途**。
- 上游许可：代码 MIT；素材允许开源使用，具体授权参考角色原型的形象授权（见上）。
- 历史来源：更早的 GIF 版本取自 `dsh-nekowhale-stickers` v1.1.3（https://github.com/Loping151/dsh-nekowhale-stickers ，作者 Loping151；原始出处 https://kiriyuki.com/meme/kit/nekowhale/ ，表情作者 可以叫我云大人 / 雾雪）。

本项目其余代码为 MIT，本目录动画素材不适用 MIT，按本 NOTICE 单独归属。本文件与动画一并分发；修改或再发布时请保留以上署名、链接与授权声明。
