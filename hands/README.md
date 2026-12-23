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

## 换成别的人物

`createHands({ assets, person })` 的 `person`（用播放器时是 `player.setPerson`）是另一个人物模型的地址。取不到或用不了时，
控制台有一条警告，仍由 `player.glb` 来打。

双人对局给一对 `[1P, 2P]`，1P 站左鼓、2P 站右鼓，哪个是 `null` 哪个就用 `player.glb`；只有这样做出来的手元里有第二个人，
`play(1P 的按键, 2P 的按键)` 给了第二份按键时他才在场。两人选了同一个模型时只下载一次，网格和贴图共用。
同一个模型站哪边都行，不用另做，也不要镜像。

模型要这样做：

- 一个 glTF 2.0 的 `.glb`，贴图都在文件里（PNG、JPEG、WebP），不用 Draco、Meshopt、KTX2 压缩。
- 单位是米，脚底在 y = 0，站在原点，面朝 −Z；手臂的静止姿势随意（T、A 都可以），手指伸直。
- 有一副蒙皮的骨架，骨骼名和 `player.glb` 相同（MakeHuman 默认骨架的名字，`.` 写成 `_`）。必须有的：
  `spine04`、`spine03`、`spine02`、`spine01`、`neck01`、`neck02`、`head`，以及左右各一套（`_L`、`_R`）
  `upperarm01`、`upperarm02`、`lowerarm01`、`lowerarm02`、`wrist`、`metacarpal1`～`metacarpal4`、
  `finger1-1`～`finger5-3`（1 是拇指）。`src/hands/person.ts` 的 `personBones` 就是这份名单。多出来的骨骼跟着上一级走。
  文件里别的节点和网格不能和它们重名，否则 three.js 会给其中一个改名，就找不到骨骼了。
- 这些骨骼静止时没有旋转和缩放，只有位移。Blender 导出的骨骼通常带旋转，要先去掉。

另外可以有（没有也能用）：

- 每根手指最后一节的 `extras.tail`：指尖相对这根骨骼的位置 `[x, y, z]`。没有就按前一节的长度估。
- 场景的 `extras.away`：离鼓多远（米），没有就是 0.565；手臂短的人要站近一点。
- 场景的 `extras.eyes`：眼睛离地多高（米）。玩家视角就从这双眼睛的位置看；没有就和 `player.glb` 一样。

玩家视角里镜头在被看的那个人头的位置，只画他自己的手和前臂，往手肘方向淡出；身体不画，但影子仍是完整的人。这由播放器按骨骼找
（`src/hands/arms.ts`），模型不用另外拆分。镜头离开头的位置（自由视角）就画出整个人；
旁边另一个座位的人总是整个画出来。
手和前臂上的东西（袖口、手镯）的权重要主要跟着 `lowerarm01` 或它下级的骨骼，另加的骨骼也挂在它们下面；
挂在别处的，玩家视角里看不到，其他视角照常显示。

### 从 MMD 模型（PMX）转

`tools/pmx-to-glb.mjs` 把 PMX 2.0 的人物转成上面要求的 glb，需要 ImageMagick：

```bash
pnpm convert:pmx 模型.pmx 人物.glb --copyright "模型名 (c) 作者"
```

骨骼要用 MMD 的常用名（`上半身2`、`腕捩`、`手捩`、`親指０` 这些也要有），缺了会报出名字。头发、裙子不会飘，表情、物理、
高光贴图和卡通着色都不带。其余选项写在脚本开头。以「Miy式 古明地こいしVer1.0」为例：

```bash
pnpm convert:pmx 古明地こいしVer1.0.pmx koishi.glb --copyright "Miy式 古明地こいし (c) MiyRain" \
  --scale 0.09 --away 0.45 --drop モーフ,ハート,涙 --blend アイライン,まゆ --forearm 袖_
```

转之前看清模型的条款：很多模型不许再分发，而放在网页上，看的人都会下载到文件。模型本身和转出来的文件不要提交到这个仓库。
