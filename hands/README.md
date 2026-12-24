# hands/：虚拟手元的素材

`src/hands/`（包的 `otview/hands`）从 `${assets}hands/` 读这四个文件。机台、鼓、棒和看板都是代码里建的，不在这里。

| 文件 | 是什么 | 来源与许可 |
|---|---|---|
| `player.glb` | 打鼓的人：74 根骨骼（手指齐全）、T 恤、牛仔裤、鞋、短发 | 由 `tools/build-player-model.mjs` 用 [MakeHuman](https://www.makehumancommunity.org) 的素材生成，素材全部是 **CC0 1.0** |
| `arcade-hall.glb` | 手元场景的 3D 室内场景：霓虹灯街机厅 | 从 [1DesignTool · Arcade hall](https://1designtool.com/3d/models/arcade-arcade-hall) 取得，按其免费商用许可使用 |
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
- 场景的 `extras.hanging`：会垂下来、会摆动的长袖和飘带，见下一节。

手臂静止时几乎伸直（肘弯不到约 15 度）的模型，看不出肘往哪边弯，播放器一律当作朝前弯。

玩家视角里镜头在被看的那个人头的位置，只画他自己的手和前臂，往手肘方向淡出；身体不画，但影子仍是完整的人。这由播放器按骨骼找
（`src/hands/arms.ts`），模型不用另外拆分。镜头离开头的位置（自由视角）就画出整个人；
旁边另一个座位的人总是整个画出来。
手和前臂上的东西（袖口、手镯）的权重要主要跟着 `lowerarm01` 或它下级的骨骼，另加的骨骼也挂在它们下面；
挂在别处的，玩家视角里看不到，其他视角照常显示。

### 会摆动的布料

`src/hands/cloth.ts` 让模型指明的骨骼垂下来、跟着手摆动，不碰到身体。没有 `extras.hanging` 的模型不走这一步。它是：

```json
{
  "bones": [{ "name": "右袖1-1", "thick": 0.03, "bend": 1.05 }],
  "seams": [["右袖1-1", "右袖2-1"]],
  "body": { "bottom": -0.7, "top": 0.4, "around": 48, "reach": [0.21, 0.21] }
}
```

- `bones`：哪些骨骼（最多 256 根）。上下级相接的是一列，从身体往外，中间不能分叉；每列的第一根固定在它的上级骨骼上。
  `thick` 是离身体至少多远（米），`bend` 是相对上一根最多折多少（弧度）。
- `seams`：并排缝在一起的两根（最多 1024 对）。飘带只有一列，不用写。
- `body`：躯干和裙子的外形。以 `root` 骨骼为原点（所以要有这根骨骼），从 `bottom` 到 `top`（米）均分成若干层，每层从 +x 往 +z 转一圈
  均分成 `around` 格，`reach` 逐层写每格最远处离中轴多远（米）。

格式不对的模型当作用不了，由 `player.glb` 来打。时间按播放时间走固定的步长，画多少帧、导出还是播放都一样；跳转后先让它垂稳。

### 从 MMD 模型（PMX）转

`tools/pmx-to-glb.mjs` 把 PMX 2.0 的人物转成上面要求的 glb，需要 ImageMagick：

```bash
pnpm convert:pmx 模型.pmx 人物.glb --copyright "模型名 (c) 作者"
```

骨骼要用 MMD 的常用名（`上半身2`、`腕捩`、`手捩`、`親指０` 这些也要有），缺了会报出名字。除眨眼外的表情、高光贴图和卡通着色都不带；
物理只保留 `--hang` 指明的悬挂布料（上一节那些数据由脚本算出来），其他物理、头发和裙子不会按物理模拟。其余选项写在脚本开头。以「Miy式 古明地こいしVer1.0」为例：

```bash
pnpm convert:pmx 古明地こいしVer1.0.pmx koishi.glb --copyright "Miy式 古明地こいし (c) MiyRain" \
  --scale 0.09 --away 0.45 --drop モーフ,ハート,涙 --blend アイライン,まゆ --forearm 袖_
```

模型有 `左目` / `右目` 时，转换会保留为 `eye_L` / `eye_R`，玩家用它让瞳孔看向前方音符密集的一侧；
有 `まばたき`（或 `目閉じ`、`ウィンク`、`blink`）的顶点 morph 时，会导出为 glTF 的 `blink` morph target，
玩家按时眨眼。缺少这些骨骼或 morph 的模型仍然能加载，只是没有对应的动态。

长袖和飘带用 `--hang 名字开头:最多折几度`，不写度数就用模型自己的物理关节的限制。那是给 MMD 的物理用的，常常太小，布会僵着，要自己试。
例如「Miy式 博麗霊夢」的袖子是 `--hang 袖:60`，「Miy式 霧雨魔理沙」腰后的飘带是 `--hang リボン２:30`。

模型有 `髪` / `ヘア` / `hair` 骨骼时，转换会保留整条头发骨链（节点名以 `hair_` 开头），玩家让它轻轻摆动；
同时被 `--hang` 指明的骨骼保留为悬挂布料，按上一节模拟，不再当头发骨链。
`--forearm` 只用于确实跟着前臂动的袖口。普通袖子应留在原骨骼（通常是 `左腕` / `右腕` 所属的 upperarm）下，
强行把所有袖子骨骼都绑到 `lowerarm01` 会让袖口在手臂弯曲时扭曲。

转之前看清模型的条款：很多模型不许再分发，而放在网页上，看的人都会下载到文件。模型本身和转出来的文件不要提交到这个仓库。
