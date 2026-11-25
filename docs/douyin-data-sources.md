# 抖音直播数据源备忘

> 页面自身请求的被动观测结果（只读，不伪造接口）。供后续功能开发查阅。

## 1. 直播间基础信息（room/web/enter）

- **获取方式**：监听页面自身请求 `https://live.douyin.com/webcast/room/web/enter/`（Playwright `response.body()`），**JSON**（约 800KB），进房时自动发起一次
- **顶层结构**：`data.{data, enter_room_id, extra, user, qrcode_url, enter_mode, room_status, partition_road_map, similar_rooms, shark_decision_conf, web_stream_url, login_lead, auth_cert_info}`
- 已知要点：
  - `data.user`：**主播**（实测昵称与页面主播名一致；`avatar_thumb/…` 头像 URL、`id_str`、`sec_uid`）——主播头像取这里（服务端下载缓存，前端不直接请求平台图）
  - `data.data`：**房间对象数组**（早期记录「为空」已过时）——`data.data[0]` 含 `id_str/title/user_count_str/cover/status/status_str` 等；**`status` 为房间状态**（双房间单次抓包实测：2=直播中、4=已结束；未覆盖取值回退 DOM 判定）
  - `data.web_stream_url`：拉流地址结构，**仅开播房间返回**（实测已结束房间无此字段）
  - `data.room_status`：顶层房间状态（实测直播中=0、已结束=2；语义待更多样本，仅作辅助）
  - `qrcode_url` / `login_lead`：登录引导相关
  - `web_stream_url` / `login_lead` / `auth_cert_info`：拉流、登录引导
- **开播状态判定**（已接入 `platforms/douyin/hook.detectLiveStatus`）：优先 `data.data[0].status`（被动观测页面自身请求），DOM 文本标记（直播已结束/正在直播/聊天区）兜底

## 2. 其他已验证数据源

### 登录用户（`/webcast/user/me/`，登录态实测）

- `data.{id, short_id, nickname, gender, signature, level, birthday, telephone, avatar_thumb, avatar_medium, avatar_large}`
- 登录用户名即取 `nickname`（登录脚本对 user-info 响应做 JSON 解析，非 DOM 提取）；同响应还提供用户 id/short_id、性别、签名、等级、生日、手机号、三档头像（thumb/medium/large 的 url_list/uri）
- `/aweme/v1/web/query/user/` 仅会话侧信息（user_uid、browser_name 等），不含昵称资料

| 请求                                                     | 内容                                                                                                          | 用途                                                     |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `/webcast/gift/list/`                                    | JSON，约 4MB：`data.pages[].gifts[]`，含 `id/name/describe/diamond_count/image.uri/asset_ids`                 | 礼物图鉴（名称/钻石价值/图片哈希解析）                   |
| `/webcast/gift/exhibition/home\|rare`                    | 点亮的礼物集合 `*.gift{gift_id,name,image,diamond_count}`                                                     | 礼物图鉴补充                                             |
| `/webcast/assets/effects/`                               | JSON，约 4MB：动效资产（`{id,name,resource_uri,resource_url}`）                                               | 皮肤/特效资产名（如「一起送烟花-腾飞烟花」）             |
| `/webcast/im/fetch/`                                     | **protobuf** 消息流（`resp_content_type=protobuf`）                                                           | 进房时的历史消息批（聊天/进场/点赞/礼物）                |
| `wss://webcast*-ws-web-*.douyin.com/webcast/im/push/v2/` | **WebSocket 推送**：PushFrame{ #8 payload = gzip 的 Messages 批量 }（与 im/fetch 同结构，`payload_type=msg`） | **实时消息主通道**（im/fetch 只给历史批，实时更新走 WS） |
| `/webcast/room/enter/`、`/webcast/user/me/`              | 房间/用户状态                                                                                                 | 辅助信息                                                 |

## 3. 关键约束与坑（已实证）

- **直播间可能无数据**：给定的测试房间可能本身没有消息/礼物/进入事件；捕获管道经必要测试（双房间对比、隔离复现、探针）验证后仍为空时，应怀疑房间无数据可用，而非管道故障

- **浏览器指纹**：Playwright 默认 HeadlessChrome UA 会让 `im/fetch` 降级为空流、聊天列表不渲染——必须常规 Chrome 指纹（已在 `BrowserInstanceManager` 默认上下文）
- **im/fetch 空响应**：`{"data":[]}` JSON（27B）或 0 字节；有消息时为 protobuf 二进制
- **`im/user/info` 不是登录用户**：该接口返回**任意用户**的资料（实测路人昵称/uid 会污染登录信号），运行时登录用户信号只认 `user/me`、`query/user`、`profile/self`
- **实时消息走 WebSocket**：进房后 im/fetch 只返回历史批，持续更新经 `webcast/im/push/v2` WS 推送（Playwright `page.on('websocket')` 被动观察）；帧为未压缩 PushFrame，#8 payload 需 gunzip 后按 Messages 解析。订阅必须在导航**之前**挂上，否则错过历史批（`platforms/douyin/hook.ts` 已按此接线）
- **IM 事件到达延迟实测**（2026-11，风见直播间在线实测，探针 事件到达延迟 = 消息时间→入管线）：到达延迟抖动大（聊天 4–73s、礼物 46–48s），呈**批量补发**特征（多条消息延迟递减同批进管线）——即「观众看到礼物/弹幕、自动化隔几秒到几十秒才处理」的感知延迟主要来自**平台 IM 送达**，不是发送逻辑（事件→发出实测 0.7–2s）。根治需核对 WS 实时帧 vs fetch 历史批的送达占比
- **换皮两类机制**：独立礼物条目（Thuglife 系）vs 宿主礼物的动效资产（万象烟花系，`asset_ids` 多值）；皮肤零加价（用户实测）；皮肤展示图/皮肤选择器名不在 gift/list 与 assets/effects（来源皮肤面板侧）
- **等级徽章**：`new_user_grade_level_vN_X.png` / `league_icon_level_X.png` / `fansclub_level_vN_X.png`；存在大量特殊徽章，未识别时 hook 输出告警（`[douyin] 未识别的等级徽章…`），按告警里的 URL 补充 `badges.ts` 匹配规则

## 4. 待办（配合请求，等直播间时间充裕时）

- [x] **礼物 giftId 字段号校准**（2026-11，用户送 1 钻「小心心」实测）：WebcastGiftMessage payload 中 **#2 = giftId**（对照图鉴 463=小心心/1钻 确认），**#7 = User**（#2 不是用户），数量取 #4/#5/#6 兜底；礼物解析已按 id 精确取价（同名双条目（463/15012 均为小心心）靠 id 区分）
- [x] **来源用户 ID**（2026-11 结构确认）：消息 User 结构 **#1 = uid**（#2 短号、#38 displayId/抖音号），已解码进 `ImUser.id`——聊天/进场/点赞/礼物**各类 IM 消息同构可解**（礼物 User 在 #7，其 #1 已实测为 uid）。事件载荷带 `userId`，**仅供内部同用户判断（缓存/去重/冷却），不进提示词、不对外展示**；DOM 兜底通道无 id
- [x] **@ 消息 ID 级匹配可行性**（2026-11，「李闪避」@小助理 实测）：**可行**。WebcastChatMessage **#41 = chat_rtf_content**（富文本模板 `{0:user}{1:string}`），其中用户提及段（实测路径 `#41.4.21.1`）内嵌**被 @ 用户的完整 User 结构**：#1 uid（实测 588968932681267）、#2 短号、#3 昵称、#38 displayId（抖音号，实测 live_bot__01）、#46 secUid。按 **uid 与登录用户 uid 比对**即可确认被 @ 的是实例登录用户（同名者 uid 不同），无需文字匹配；登录用户 uid 从 user-info 响应的 `id` 捕获（hook 已解，变化时记日志 `[douyin] 登录用户: nick=… uid=…`）
- [x] **正常用户消息判据**（2026-11 实测）：真实聊天走 IM 且带发送者 uid；DOM 兜底通道无 id，且把「来了 / 送出了 × 1 / 为主播点赞了」横幅误收为聊天（事件日志出现无 id 的假「对话事件」与 IM 真消息成对）——已按**有无发送者 id** 判定用户消息：无 id 不发 `chat.message`，去重键同按 id（同名用户互不吞消息）
- [x] **同用户判定一律按 userId**（2026-11 用户规范）：凡「同一用户」判定（本地缓存/去重键/用户冷却等），能取到 userId 即按 userId，避免同名误判；DOM 兜底无 id 回退昵称。**userId 仅内部逻辑使用，不暴露给用户**（不进提示词/模板/界面）。已改：聊天/进场/点赞/礼物的本地去重缓存键均按 userId；用户冷却（`cooldownSec`）逻辑待自动化处理器定稿后实现，届时同用户判断同样用 userId
- [x] **关注/分享的结构标记**（2026-11，风见直播间「李闪避」关注+分享实测）：独立类型 **WebcastSocialMessage**，判据用消息内**模板 key 字段**（结构标记，非内容匹配）：**`room_follow_msg`**=关注（模板 `{0:user} 关注了主播`）、**`room_share_msg`**=分享（模板 `{0:user} 分享了直播`）；User 结构同构（#1 uid 实测 539194720541203）。「感谢关注/感谢分享」功能按 type+key 判定即可。**已接入**（D25，2026-11）：`decodeSocial`（im-protocol，User 在 payload #2、key 在 Common#8.1）→ `follow.received`/`share.received` → `followThanks`/`shareThanks` 消息组（与感谢点赞同构，程序设置含默认模板与提示词）
- [x] **主播消息的结构标记**（2026-11，风见直播间主播发「123」实测）：主播弹幕**与观众同类型** `WebcastChatMessage`（无专属 type）。判据 = **发送者 User#1 uid 与进房响应 `room/web/enter` 的 `data.user`（主播）uid 比对**（结构标记，不按消息内容匹配；uid 仅内部判定）。实测样本（2 个 msgId，WS+fetch 各一条重复共 3 条采样）：User #1=62289033659、#2 短号、#3=昵称「风见」、#38=抖音号；顶层 shape=**#1,2,3,9,15**（**无 #21**——同房间观众消息普遍多一个 #21=50，@ 消息另有 #41 rtf/#78），但其他直播间部分观众同样无 #21，**shape 不能单独作判据**；User 尾部 #66=1/#68=昵称/#73 在观众（李闪避）身上同样存在，**非主播标记**；User#22 内层实测主播 `#1=50 #2=36156` 与观众不同，但字段含义未定、样本少，暂不作判据。**缺口已修（2026-11，待直播恢复验证）**：原 `pickAnchorIdentity`（hook.ts）只读 `id/user_uid/uid`，而本表实测 `data.user` 身份字段是 **`id_str`/`sec_uid`** → anchorUid 一直取不到，「主播消息」取证日志从未触发；已补读 `id_str`。配套功能（D25）：`chat.message` 附 `fromAnchor`（主播消息绕过自发言过滤），核心 `hostControl` 处理主播指令 `/stop`（精确匹配，置暂停 + 运行日志注明由主播暂停）
- [x] **匿名/身份标记**（2026-11，122357008741 匿名房间实测：页面 API 抓包 + web 渲染逻辑逆向，全程未登录只读）：
  - **房间级「匿名」开关（进房判定，2026-11 两个直播态房间对照实测）** = 进房响应 `room.room_auth.UserCard`：**`false` = 该房间已开启匿名（身份隐藏）**（122357008741 实测 false；对照非匿名直播房间 971054279946 实测 true；下播房间进房返回桩数据无 room_auth，须在开播/可取到 room_auth 时判定）。web 端昵称渲染即以它为门：`UserCard=false` 时普通观众显示「首字符+*****」（`desensitized_nickname` 兜底 `nickname`），主播/管理员/自己（`anchor.id_str`/`admin_user_ids_str`/本人）显示真名。进房判定匿名后，消息侧配合匿名标记（uid=111111 等）决定处理策略
  - **用户级标记**（`webcast/linkmic/list` 等 User JSON 实测字段）：`is_anonymous`（匿名）、`mystery_man`（神秘人）、`desensitized_nickname`（脱敏昵称）；实测连线双方（林锦彦🔆/烤冷面🍜）均为 false/0/""，**取值域待匿名用户样本激活**
  - **消息级标记**（WebcastChatMessage，web 端渲染逻辑确认）：`show_identity`（===1 时显示身份标签）+ `identity_label.url_list`（身份标签图，intercom_icon 即其中之一）——**判定用这两个结构字段，不比对图片 URL**；该组字段是否仅用于跨房间消息（还是通用身份标签）待消息样本比对
  - **对方直播间消息的辅助判据**：连线关系取 `webcast/linkmic/list`（对方主播 uid/昵称、battle_id/channel_id）与进房 `linker_map`；进房 `AnchorABMap.chat_intercommunicate_pk/multi_anchor`（=2 即聊天互通开启）
  - **IM 级匿名标记（2026-11 匿名历史通道实测样本，6 条 WebcastChatMessage）**：**User#1 = 111111（占位 uid）且 User#1028 = "111111"** 同值——匿名用户判定首选 `#1 === 111111`（结构标记，不看昵称/头像）；伴随特征：User#2（短号）与 #38（抖音号）**缺失**、#3/#68=脱敏昵称（如「李***」首字符+***）、#22=空、头像=`webcast/small_DefAvatar.png`、#73 secUid 为脱敏值；等级/粉丝团徽章仍保留（#21/#24/#61）。⚠️ 若所有匿名用户共用 111111，按 userId 的去重/冷却会把匿名用户混为一人；且**未登录视角的 111111 是否等于登录后视角待验证**（web 端另有客户端脱敏规则，登录态可能收到真实 uid + `desensitized_nickname`）
  - **匿名通道实测形态**：未登录页面**无 WS**、`im/fetch` 轮询**恒空**（消息存在期间也不送达）；唯一可用通道是 **`GET /webcast/im/fetch/history/`**（页面自身接口，`MoreHistChat=1` 时前端滚动聊天区才调；参数同 im/fetch + `need_persist_msg_count=15&device_id=<user_unique_id>&cursor=`，响应 protobuf：#1 信封批 + #2 cursor（`t-<ts>_h-<msgId>`）+ #3 history_no_more）——历史轮询可作匿名观测通道
  - **普通本地消息结构基线**（匿名 6 条实测）：顶层 shape=`#1,2,3,9,15`，**无 show_identity/identity_label 字段**——与 web 渲染规则一致（`show_identity===1` 才显示 `identity_label` 图标）
  - **对方直播间消息的结构标记（2026-11 连线中实测，12 条跨房间样本）**：WebcastChatMessage 的 **User 徽章**（挂在 User#21/#57/#61/#78.1.2）含「对方直播间用户勋章」徽章——结构判据 = 徽章 **`#3=14 / #4=26 / #6=4`**（徽章类型编号，对照：本地等级徽章 #3=16/#4=32/#6=1，粉丝团徽章 #6=7）；其 `#8.#4` 名称文本「对方直播间用户勋章」仅佐证，**不按 intercom_icon URL 判定**。辅助判据：消息顶层 **#17=1（+#18=1）** 仅出现在跨房间消息（12/12 有，本地 1/1 无）；**User#57**（该徽章重复位，本地用户无此字段）也可作辅助。连线关系取 `webcast/linkmic/list`（对方主播 uid/昵称、battle/channel id）；进房 `AnchorABMap.chat_intercommunicate_pk/multi_anchor`=2（聊天互通开启）。**已接入拦截**（D27）：`decodeUser` 按徽章 `#8.#4` 名称字段判定置 `crossRoom`，hook 入口整体拦截——跨房间消息不产出事件、不触发任何功能
  - **匿名 uid 分配规则（实测）**：**所有匿名用户共用占位 uid 111111**（4 个不同用户 13 条消息实测）——直接按 userId 判同用户会把匿名用户混为一人。**替代身份键 = User#73（脱敏 id）**：每人唯一且跨消息稳定（实测验证），已实现 `identityKeyOf` 身份键阶梯（真 uid → #73 → secUid → 昵称，D26）；昵称脱敏后仅剩首字符（如「用\*\*\*」），单独作键会撞名
  - 顺带确认：进房 `data.user` 仅 `id_str` 无数字 `id`（印证 pickAnchorIdentity 补读 id_str 的修复）
- [ ] **匿名字段号的登录态视角**（挂起，不中断）：未登录视角为 111111+脱敏名；登录态进入匿名房间时 IM 是否改发真实 uid + `desensitized_nickname`/`is_anonymous`/`mystery_man` 待验证（影响「按 userId 判同用户」在匿名房间的正确性）
- [ ] 皮肤展示名/皮肤图的面板侧数据源定位（需要打开皮肤选择器观察其网络请求）
