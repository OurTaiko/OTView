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

## 导出给游戏

机台、打鼓的动作和 `player.glb` 都以这里的为准，游戏要用的由脚本从源码算出来，不手抄：

```bash
pnpm export:cabinet [目录] [--shots]
```

写到 `reference/out/cabinet/`（不进仓库），或给出的目录。机台上印的图是用画布画的，所以要一个浏览器：脚本在后台打开本机的 Chrome 或 Edge，
都没有时报出一个地址，用别的浏览器打开即可（`CHROME` 可以指定浏览器程序）。`--shots` 另存近、远两级和低模同原来并排的截图到 `shots/`。
改了 `src/hands/` 里的机台、鼓、动作或人物后重跑，再到游戏那边更新。

| 文件 | 是什么 |
|---|---|
| `cabinet.glb`、`cabinet_far.glb` | 机台的近、远两级，不超过 2 万和 3 千个三角形。按较低的精细度重建，再去掉从外面看不见的面 |
| `cabinet.png` | 两级共用的贴图，2048×2048。在 glb 旁边，不在里面，三个文件要放在一起 |
| `drum.json` | 鼓面、棒、站位、屏幕的位置和动作的全部常数；各项的意思写在文件的 `about` 里 |
| `drum-poses.json` | 一段固定的击打在许多时刻的骨骼旋转和棒的位置，给别处实现的同一套动作对照。不含眨眼、眼珠、布料和头发 |
| `player_low.glb` | `player.glb` 的低模，不超过 3 千个三角形、一张 512×512 的 PNG（在文件里）；骨骼的名字、层级和位置都不变 |

都以米为单位，坐标轴照 glTF：+x 向右，+y 向上，原点在机台正中的地板上，屏幕朝着 +z 那边的人。

机台的网格按名字分：`screen` 是屏幕（UV 占满 0–1，换成自己的画面），`skin_1p`、`skin_2p` 是鼓面，`rim_1p`、`rim_2p` 是鼓边（各自可以发光），
`lamps` 是自己发光的灯，`sticks` 是挂着的棒（有人在打时可以藏起来），其余都在 `body`。
低模有两个网格：`player-body` 不透明，`player-hair`（头发和眉毛）按透明度裁切、两面都画。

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
- 文件不能太费时：材质最多 256 个，图元（primitive）最多 1024 个（同一网格挂几个节点就算几次），所有蒙皮的关节合计最多 16384 个，
  JSON 段最多 2 MiB，要读出的数字和图片合计最多 64 MiB。网站上传时照这些检查（后端 `internal/playermodel`），游戏里读别人的模型时也照这些
  （`Runtime/World/People/GlbContent.cs`），三处一起改。
- 静止时高过 3 米、离中心超过 1.5 米或低于地面 0.5 米的模型能上传、播放器里能用，但游戏的世界模式里显示成默认人物。
- 这些骨骼静止时没有旋转和缩放，只有位移。Blender 导出的骨骼通常带旋转，要先去掉。

另外可以有（没有也能用）：

- 每根手指最后一节的 `extras.tail`：指尖相对这根骨骼的位置 `[x, y, z]`。没有就按前一节的长度估。
- 场景的 `extras.away`：离鼓多远（米），没有就是 0.565；手臂短的人要站近一点。
- 场景的 `extras.eyes`：眼睛离地多高（米）。玩家视角就从这双眼睛的位置看；没有就和 `player.glb` 一样。
- 场景的 `extras.hanging`：会垂下来、会摆动的长袖和飘带，见下一节。
- `eye_L`、`eye_R` 两根骨骼：眼睛。看着机台屏幕上自己的那条轨道，1P 看上面、2P 看下面，在判定圈到后面的音符之间一下一下地转。
  头也朝那边转一部分，没有这两根骨骼的模型只转头。
- 名为 `blink` 的 morph target（网格的 `extras.targetNames`）：为 1 时双眼闭上。每隔几秒眨一次，两个人不会同时眨。
- 名字以 `hair_` 开头的骨骼：头发。每一绺轻轻地摆，发梢比发根晚；名字里有 `前髪`、`横髪`、`もみあげ` 的摆得小，免得进到脸里。
  要跟着动作甩起来的长发用 `extras.hanging`。
- `sleeve01_L`、`sleeve02_L` 和右边的 `_R`：宽袖沿上臂、前臂的两根骨骼，原点在肩和肘，`sleeve02` 是 `sleeve01` 的子骨骼。
  它们跟着手臂走，但自己绕手臂转，让静止时朝下垂的那一侧总在手肘下面；并到手臂骨骼上的话，那一侧会朝着身体，布料会从袖管里穿过去。
  袖管和从它垂下来的 `extras.hanging` 都要绑到这两根上。

眼睛、头发和袖子的骨骼静止时也不能有旋转，有旋转的不会动。眼睛和头发只由播放时间算出（`src/hands/face.ts`、`hair.ts`），跳转、暂停、导出都一致。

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

骨骼要用 MMD 的常用名（`上半身2`、`腕捩`、`手捩`、`親指０` 这些也要有），缺了会报出名字。眼睛（`左目`、`右目`）、
眨眼（顶点 morph `まばたき`、`目閉じ`、`目を閉じる` 或 `blink`）和头发（名字里有 `髪`、`ヘア` 或 `hair` 的骨骼）会带过来，没有就不带；
宽袖另有一条手臂的（`腕+`、`ひじ+`）会转成上面的 `sleeve` 骨骼。别的表情、高光贴图和卡通着色都不带。物理也不带，只有 `--hang` 指明的骨骼会摆动（上一节那些数据由脚本算出来），裙子不会飘；
头发被 `--hang` 指明时当布料，不当头发。其余选项写在脚本开头。以「Miy式 古明地こいしVer1.0」为例：

```bash
pnpm convert:pmx 古明地こいしVer1.0.pmx koishi.glb --copyright "Miy式 古明地こいし (c) MiyRain" \
  --scale 0.09 --away 0.45 --drop モーフ,ハート,涙 --blend アイライン,まゆ --forearm 袖_
```

长袖和飘带用 `--hang 名字开头:最多折几度`，不写度数就用模型自己的物理关节的限制。那是给 MMD 的物理用的，常常太小，布会僵着，要自己试。
例如「Miy式 博麗霊夢」的袖子是 `--hang 袖:30`，「Miy式 霧雨魔理沙」腰后的飘带是 `--hang リボン２:30`。

`--forearm` 只给确实跟着前臂动的袖口用；肘以上的袖子绑到前臂，弯手臂时会扭。

转之前看清模型的条款：很多模型不许再分发，而放在网页上，看的人都会下载到文件。模型本身和转出来的文件不要提交到这个仓库。

## 换场景

机台默认立在一块空地上。`createHands({ assets, room })` 的 `room` 是页面自己给的场景，包里没有：

```ts
room: {
  model: { urls: ['https://…/hall.glb'] }, // 一个 .glb，数据都在文件里，单位是米
  at: [0, 0, 0], // 模型的原点放在哪里；机台在 (0, 0, 0)，屏幕朝 +z，地板是 y = 0
  without: [], // 不要的部件的名字，例如占着机台位置的东西
}
```

取不到或用不了时控制台有一条警告，机台仍立在空地上。离镜头 4.4 米以外渐渐隐入雾里，8.3 米以外看不见，自由视角最远走到 4 米。
本仓库的页面用 `?room=`、`&roomAt=`、`&roomWithout=` 试。

例如 [1DesignTool 的 Arcade hall](https://1designtool.com/3d/models/arcade-arcade-hall) 是
`at: [-1.85, -0.16, 2.9], without: ['arcadehall_island']`。它的[许可](https://1designtool.com/3d/license)让人免费用在网站和应用里，
但不许单独再分发模型文件，所以不放进这个公开仓库和包里；要用的页面自己下载、自己提供。
