# hands/：虚拟手元的素材

`src/hands/`（包的 `otview/hands`）从 `${assets}hands/` 读这三个文件。机台、鼓、棒和看板都是代码里建的，不在这里。

| 文件 | 是什么 | 来源与许可 |
|---|---|---|
| `player.glb` | 打鼓的人：74 根骨骼（手指齐全）、T 恤、牛仔裤、鞋、短发 | 由 `tools/build-player-model.mjs` 用 [MakeHuman](https://www.makehumancommunity.org) 的素材生成，素材全部是 **CC0 1.0** |
| `play.png` | OurTaikoPlay 的图标 | 本项目自己的，缩自游戏的 `Branding/AppIcon.png` |
| `net.png` | OurTaikoNet 的图标 | 本项目自己的，缩自网站的 `assets/branding/icon.png` |

`player.glb` 用到的 MakeHuman 素材（CC0 的依据是其仓库的 `LICENSE.md` C 节与 `LICENSE.ASSETS.md`，素材包页面也逐项标明 CC0）：

- 仓库 `makehumancommunity/makehuman` 提交 `a8bc2d54`：基础人体 `base.obj`、体形目标、默认骨架和权重；
- 官方素材包 `makehuman_system_assets_cc0.zip`：皮肤 `young_asian_male`、衣服 `male_casualsuit04`、鞋 `shoes02`、头发 `short04`、眼睛 `low-poly`、眉毛 `eyebrow001`。

改过的地方：T 恤改成深灰，原来的 MakeHuman 图案换成 OurTaikoPlay 的图标；被衣服盖住的皮肤从模型和贴图里去掉；脸和脚趾的骨骼并进上一级。脚本里写着每个源文件的 SHA-256，重新生成：

```bash
pnpm build:person
```

需要 `unzip` 和 ImageMagick；源文件（约 280 MB）下载到 `reference/out/makehuman/`，不进仓库。
