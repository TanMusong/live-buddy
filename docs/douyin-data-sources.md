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

| 请求                                        | 内容                                                                                          | 用途                                         |
| ------------------------------------------- | --------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `/webcast/gift/list/`                       | JSON，约 4MB：`data.pages[].gifts[]`，含 `id/name/describe/diamond_count/image.uri/asset_ids` | 礼物图鉴（名称/钻石价值/图片哈希解析）       |
| `/webcast/gift/exhibition/home\|rare`       | 点亮的礼物集合 `*.gift{gift_id,name,image,diamond_count}`                                     | 礼物图鉴补充                                 |
| `/webcast/assets/effects/`                  | JSON，约 4MB：动效资产（`{id,name,resource_uri,resource_url}`）                               | 皮肤/特效资产名（如「一起送烟花-腾飞烟花」） |
| `/webcast/im/fetch/`                        | **protobuf** 消息流（`resp_content_type=protobuf`）                                           | 聊天/进场/点赞/礼物实时事件（主捕获通道）    |
| `/webcast/room/enter/`、`/webcast/user/me/` | 房间/用户状态                                                                                 | 辅助信息                                     |

## 3. 关键约束与坑（已实证）

- **浏览器指纹**：Playwright 默认 HeadlessChrome UA 会让 `im/fetch` 降级为空流、聊天列表不渲染——必须常规 Chrome 指纹（已在 `BrowserInstanceManager` 默认上下文）
- **im/fetch 空响应**：`{"data":[]}` JSON（27B）或 0 字节；有消息时为 protobuf 二进制
- **换皮两类机制**：独立礼物条目（Thuglife 系）vs 宿主礼物的动效资产（万象烟花系，`asset_ids` 多值）；皮肤零加价（用户实测）；皮肤展示图/皮肤选择器名不在 gift/list 与 assets/effects（来源皮肤面板侧）
- **等级徽章**：`new_user_grade_level_vN_X.png` / `league_icon_level_X.png` / `fansclub_level_vN_X.png`；存在大量特殊徽章，未识别时 hook 输出告警（`[douyin] 未识别的等级徽章…`），按告警里的 URL 补充 `badges.ts` 匹配规则

## 4. 待办（配合请求，等直播间时间充裕时）

- [ ] **礼物 giftId 字段号校准**：在任意直播间送一个 1 钻礼物（如小心心），抓一包 `im/fetch` 即可钉死 `WebcastGiftMessage` 的 giftId/数量字段映射——完成后礼物解析按 id 精确取价（根治同名/换皮/场景版歧义）
- [ ] 皮肤展示名/皮肤图的面板侧数据源定位（需要打开皮肤选择器观察其网络请求）
