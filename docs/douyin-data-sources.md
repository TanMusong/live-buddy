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
  - `qrcode_url` / `login_lead` / `auth_cert_info`：登录引导与认证信息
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

## 4. IM 协议字段与结构标记速查

- **礼物（`WebcastGiftMessage`）**：payload **`#2 = giftId`**（对照图鉴精确取价，同名双条目靠 id 区分）、**`#7 = User`**（`#1 = uid`），数量取 `#4/#5/#6` 兜底。
- **用户（`User`）**：`#1 = uid`（`#2` 短号、`#3` 昵称、`#38` displayId/抖音号、`#46` secUid、`#73` 脱敏 id）；进房 `data.user` 仅 `id_str` / `sec_uid`（无数字 `id`）。`userId` 仅供内部同用户判断（缓存/去重/冷却），不进提示词、不对外展示；DOM 兜底通道无 id。
- **@ 消息（`WebcastChatMessage`）**：`#41 = chat_rtf_content`（富文本模板 `{0:user}{1:string}`），用户提及段路径 `#41.4.21.1` 内嵌被 @ 用户的完整 `User` 结构，按 `#1 uid` 与登录用户 uid 比对判定。
- **关注 / 分享（`WebcastSocialMessage`）**：按 `Common#8.1` 模板 key 结构标记判别——`room_follow_msg` = 关注、`room_share_msg` = 分享；`User` 在 payload `#2`。
- **主播消息（`WebcastChatMessage`）**：与观众同类型，按发送者 `User#1 uid` 与进房 `room/web/enter` 的 `data.user.id_str` 比对判定（不按 shape 或 User 尾部字段判定）。
- **匿名房间与身份键阶梯（D26）**：
  - 房间级匿名开关 = 进房响应 `room.room_auth.UserCard === false`（下播桩数据无 `room_auth`，须在开播时判定）。
  - IM 级匿名用户特征：`User#1 === 111111` 且 `User#1028 === "111111"`，伴随 `#2`/`#38` 缺失、`#3`/`#68` 为脱敏昵称（首字符+`***`）、`#73` 为脱敏 id。
  - 匿名房同用户身份键阶梯（`identityKeyOf`）：真 uid（非 111111）→ `User#73` 脱敏 id（每人唯一且跨消息稳定）→ `secUid` → 昵称兜底；出站称呼脱敏为首字符+`***`。
  - 匿名历史通道：未登录页面无 WS、`im/fetch` 恒空，仅 `GET /webcast/im/fetch/history/` 返回 protobuf（`#1` 信封批 + `#2` cursor + `#3` history_no_more）。
- **跨房间消息拦截（D27）**：`User` 徽章（`#21/#57/#61/#78.1.2`）含「对方直播间用户勋章」（`#3=14 / #4=26 / #6=4`，`#8.#4` 名称佐证；辅助特征：消息顶层 `#17=1`、`User#57`），`decodeUser` 置 `crossRoom` 并在 hook 入口整体拦截。

## 5. 待确认项

- [ ] **匿名字段号的登录态视角**：未登录视角为 `111111` + 脱敏名；登录态进入匿名房间时 IM 是否改发真实 uid + `desensitized_nickname`/`is_anonymous` 待验证（影响匿名房间同用户判定）。
- [ ] **皮肤展示名 / 皮肤图的面板侧数据源定位**：需打开皮肤选择器观察其网络请求。
