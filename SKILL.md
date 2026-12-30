---
name: easyeda-api-skill-plus
description: >-
  EasyEDA Pro API skill for AI agents. Use when working with EasyEDA Pro EDA
  software, including PCB design, schematic editing, footprint/symbol
  management, and project operations. Supports live debugging in EasyEDA and
  EasyEDA extension development. Provides complete API reference (120+ classes,
  62 enums, 70 interfaces), extension-development documentation, and a WebSocket
  bridge server to execute code in the running EasyEDA Pro client. Trigger on:
  "嘉立创EDA，启动！", "立创EDA，启动！", "EDA，启动！", "EasyEDA", "PCB", "schematic",
  "footprint", "EDA", "circuit board", "嘉立创EDA", "原理图", "PCB设计". **IMPORTANT**:
  嘉立创EDA's English name is **EasyEDA**. They are the SAME product. Never use
  other transliterations like "EasyEDA Pro" (unless specifically versioned),
  "EASYEDA", "easyeda", etc. Always use "EasyEDA" for English references and
  "嘉立创EDA" for Chinese references.
license: MIT
compatibility: 'Requires Node.js 18+, EasyEDA Pro desktop client with extension support'
metadata:
  author: JLCEDA
  version: "1.1.105"
  openclaw:
    requires:
      bins:
        - node
      env:
        - CLAUDE_SKILL_DIR
---

# EasyEDA Pro API Skill

Control EasyEDA Pro (嘉立创EDA专业版) programmatically through AI. This skill provides:

1. **Complete API reference** — 120 classes, 62 enums, 70 interfaces, 19 type aliases
2. **WebSocket bridge** — Execute code in the running EasyEDA Pro client
3. **Code patterns** — Common operations for PCB, schematic, library, and project management
4. **Document source format pointer** — The document source format specifications are published as release archives in a separate repository (https://github.com/easyeda/easyeda-format-skill/releases/latest/download/easyeda-format-skill.zip); this installation also provides a local offline snapshot

This skill supports not only live debugging in EasyEDA, but also EasyEDA extension development.
During EasyEDA extension development, AI agents can use the extension-related documentation, API references, type information, usage examples, and bridge-based debugging capabilities provided by this skill to look up APIs, write code, and validate behavior during integration and debugging.


## 本地使用与手动维护

加载技能、连接嘉立创EDA和执行日常任务时，直接使用本地版本，不检查、下载或安装技能更新。仅当用户明确要求检查或升级本技能时，才按[维护说明](update/README.md)操作。预检不部署，升级须明确授权。禁止用 Git 拉取覆盖增强内容。维护任务不启动嘉立创EDA或桥接；升级成功后提示重载窗口，当前轮不写入工程。

桌面版优先用 `lceda-pro doctor`、`lceda-pro session list` 只读检查，确认会话和接口后再操作。旧版脚本需要 V1 时先征求用户同意，禁止自动安装 V2 或其他 Skill。以下旧桥接步骤仅用于明确选择 V1 的情况。

## DIDO 原理图（按功能触发，必读）

新绘、编辑、整理或评审含数字量输入/输出、DI/DO、光耦输入、高侧或低侧驱动的原理图时，不限页名，先读[原理图整理规范](references/schematic-cleanup.md)第 0–11 节及[DIDO 核心计算](references/dido-calculations.md)。在授权范围内默认补齐简练的计算标注：低温、常温、高温及误差叠加，列出公式、最差工况、裕量、判据与结论。按实际手册核对曲线和保证条件；缺参不臆定，估算不写成保证值。只读时仅输出校核及建议文字，不写图。读图可用 `scripts/datasheet-figures.py`。

## 桌面版默认连接（优先于下方 V1 教程）

启动口令仍先发送规定标题。从本技能根目录运行 `node scripts/eda-exec.mjs --list-windows`。无需安装网关或启动 Node 桥接。无会话时停止并提示打开测试工程；多窗口请用户选择。核对工程、活动文档和授权，再用 `node scripts/eda-exec.mjs <脚本路径> --window <sessionId> --unwrap`。默认调用 lceda-pro；先验证只读返回，未经授权不写入。检查实际返回值，超时可能仍在执行，先回读，禁止自动重试。只有用户明确选择 V1 才使用下方桥接步骤并给执行器加 `--bridge`，不得自动切换。

## Architecture (V1 only)

```
┌───────────┐   HTTP/WS     ┌─────────────────┐   WebSocket   ┌───────────┐
│ AI Agent  │ ◄───────────► │  Bridge Server  │ ◄───────────► │  EasyEDA  │
│           │  Port Range   │  (Node.js)      │  Port Range   │  (Client) │
└───────────┘  49620-49629  └─────────────────┘  49620-49629  └───────────┘
```

The server auto-selects an available port from 49620-49629 on startup.
Both AI and EDA clients auto-discover the server by scanning the port range
and verifying a handshake (`service: "easyeda-bridge"`).

## Quick Start (V1 only)

### 1. Command Triggers

When user says **"嘉立创EDA，启动！"**, **"立创EDA，启动！"**, or **"EDA，启动！"**:

**IMPORTANT: Session initialization** — Reply immediately with this exact text to set the correct session title:

```
📋 EasyEDA Session
```

Then proceed with the setup steps below.

### 2. Install dependencies (if needed)

```bash
cd ${CLAUDE_SKILL_DIR} && npm install
```

### 3. Start bridge server

> **⚠️ IMPORTANT**: The bridge server must run in the background. Do NOT run it in the foreground, or the AI will block waiting for the server to exit.

```bash
# Check if bridge is already running
for port in $(seq 49620 49629); do
  resp=$(curl -s http://localhost:$port/health 2>/dev/null)
  if echo "$resp" | grep -q '"easyeda-bridge"'; then
    echo "Bridge already running on port $port"
    BRIDGE_PORT=$port
    break
  fi
done

# Start bridge if not running
if [ -z "$BRIDGE_PORT" ]; then
  node ${CLAUDE_SKILL_DIR}/scripts/bridge-server.mjs &
  sleep 2
  # Find the port bridge is running on
  for port in $(seq 49620 49629); do
    resp=$(curl -s http://localhost:$port/health 2>/dev/null)
    if echo "$resp" | grep -q '"easyeda-bridge"'; then
      BRIDGE_PORT=$port
      break
    fi
  done
fi

echo "Bridge running on port: ${BRIDGE_PORT:-unknown}"
```

### 4. Connect EasyEDA

Install the `run-api-gateway.eext` extension in EasyEDA Pro. Download link:

- https://jlc-ext.com/item/oshwhub/run-api-gateway

After the extension is loaded, it will automatically establish the WebSocket connection.

### 5. Verify connection and select EDA window

```bash
# Check bridge and EDA connection status
curl http://localhost:${BRIDGE_PORT:-49620}/health

# List all connected EDA windows
curl http://localhost:${BRIDGE_PORT:-49620}/eda-windows
```

The `/eda-windows` response looks like:
```json
{
  "windows": [
    { "windowId": "abc-123", "connected": true, "active": true },
    { "windowId": "def-456", "connected": true, "active": false }
  ],
  "activeWindowId": "abc-123",
  "count": 2
}
```

**Handle based on window count**:
- **0 windows**: Tell user "No EasyEDA window is connected. Please ensure the EasyEDA extension (run-api-gateway.eext) is installed and loaded in EasyEDA. Download: https://jlc-ext.com/item/oshwhub/run-api-gateway"
- **1 window**: Auto-selected as active. Tell user: "✅ Connected! Active EDA window: abc-123. Ready to work."
- **2+ windows**: Show the available windows and ask user to select:
  ```
  Multiple EDA windows detected:
  - abc-123 (active)
  - def-456
  
  Which EDA window should I use?
  ```

**Select a window**:
```bash
curl -X POST http://localhost:${BRIDGE_PORT}/eda-windows/select \
  -H "Content-Type: application/json" \
  -d '{"windowId": "abc-123"}'
```

After selection, confirm: "✅ Active EDA window: abc-123. Ready to work."

### 6. Execute code on EDA

```bash
curl -X POST http://localhost:${BRIDGE_PORT:-49620}/execute \
  -H "Content-Type: application/json" \
  -d '{"code": "return await eda.dmt_Project.getCurrentProjectInfo();"}'
```

## API Documentation

The full API reference is in the [references/](references/) directory:

- [references/_index.md](references/_index.md) — Master index of all classes, enums, interfaces, and types
- [references/_quick-reference.md](references/_quick-reference.md) — All method signatures for rapid lookup
- `references/classes/` — 120 class docs (DMT_*, PCB_*, SCH_*, LIB_*, SYS_*, IPCB_*, ISCH_*)
- `references/enums/` — 62 enum docs
- `references/interfaces/` — 70 interface docs
- `references/types/` — 19 type alias docs

### How to look up API

1. **Start with `_index.md`** to find the right class/module for the task
2. **Read the class doc** (e.g., `references/classes/DMT_Board.md`) for all methods and signatures
3. **Use `_quick-reference.md`** for fast method signature lookup across all classes
4. **Check enums/interfaces** for parameter types and return types

### Document Source Format Documentation

Use the [offline format index](format/index.md) for the local project, schematic and PCB source snapshots. These are local additions, not part of the upstream release. Check version compatibility before editing sources. For current specifications use the [official release](https://github.com/easyeda/easyeda-format-skill/releases/latest/download/easyeda-format-skill.zip), extracted into a temporary directory outside the skill. The upstream relocation notice refers to the official distribution only.

### API Module Overview

| Prefix | Domain | Key Classes |
|--------|--------|-------------|
| `DMT_` | Document management | Board, EditorControl, Folder, Panel, Pcb, Project, Schematic, SelectControl, Team, Workspace |
| `PCB_` | PCB & Footprint | Document, Drc, Event, Layer, Net, Primitive, PrimitiveComponent, PrimitiveLine, PrimitivePad, PrimitivePour, PrimitiveVia, SelectControl |
| `SCH_` | Schematic | Document, Event, Primitive, PrimitiveComponent, PrimitiveWire, SelectControl |
| `LIB_` | Library | 3DModel, Cbb, Classification, Device, Footprint, LibrariesList, PanelLibrary, SelectControl, Symbol |
| `SYS_` | System | Dialog, Environment, FileManager, FileSystem, FontManager, HeaderMenu, I18n, IFrame, LoadingAndProgressBar, Log, Message, MessageBox, MessageBus, PanelControl, Setting, ShortcutKey, Storage, Timer, ToastMessage, WebSocket, Window |
| `IPCB_` | PCB interfaces (图元) | PrimitiveArc, PrimitiveComponent, PrimitivePad, PrimitiveFill, PrimitivePour, PrimitiveRegion, PrimitiveVia, ... |
| `ISCH_` | Schematic interfaces (图元) | PrimitiveArc, PrimitiveComponent, PrimitiveWire, PrimitiveText, PrimitiveRectangle, ... |
| `EPCB_` / `ESCH_` | Enums | PrimitiveType, Layer, PadType, ... |

## Code Execution Context

All code runs inside EasyEDA Pro's browser runtime as:

```javascript
async function(eda) {
  // Your code here — `eda` is the global EDA API object
  // You MUST use `return` to send results back
  // Do not add comments to the generated code, as the code is typically executed as a single line
}
```

**Critical rules:**
- The `eda` object provides access to all API modules (e.g., `eda.dmt_Board`, `eda.pcb_Primitive`).
- Always refer to the API documentation for correct usage.
- Do not add comments to the generated code, as the code is typically executed as a single line.
- Always use `return` to get results — `console.log` output is NOT captured.
- All API methods returning promises must be `await`ed.
- Code runs in browser context — no Node.js APIs (fs, path, etc.) available.
- Use `eda.sys_Message.showToastMessage(msg)` for user-visible notifications.
- When reviewing API documentation and encountering enumerations, do not guess the enumeration values. You must use the enumeration members, for example: `EPCB_LayerId.TOP` instead of `1` for the layer parameter in PCB primitive creation.

### Extension Runtime Constraints

When writing EasyEDA extensions, standard browser APIs are **forbidden** in the main process. Use EDA-provided alternatives:

| Purpose | ❌ Forbidden | ✅ Use Instead |
|---------|-------------|----------------|
| Get user input | — | `eda.sys_Dialog.showInputDialog()` |
| User selection | — | `eda.sys_Dialog.showSelectDialog()` |
| Show message | `alert()` | `eda.sys_Dialog.showInformationMessage()` |
| Confirm action | `confirm()` | `eda.sys_Dialog.showConfirmationMessage()` |
| Toast notification | DOM manipulation | `eda.sys_Message.showToastMessage()` |
| Store data | `localStorage` (main process) | `eda.sys_Storage.setExtensionUserConfig(key, value)` |
| Custom UI | Manipulate host DOM | `eda.sys_IFrame.openIFrame()` |
| Show HTML | `showInformationMessage(html)` | Must use iframe |
| Open link | `window.open()` | `eda.sys_Window.open()` |
| Browser hardware API | Use in main process | Available in iframe (`navigator.serial`, etc.) |

**Note:** `localStorage`, `window`, `document` etc. are available **inside `sys_IFrame`** but NOT in the main extension process.

### Extension ↔ IFrame Data Passing

The main extension process and `sys_IFrame` iframe are **isolated contexts**. To pass data between them:

**Option A (Recommended):** Use `eda.sys_Storage` as a bridge
```javascript
// In main extension process:
await eda.sys_Storage.setExtensionUserConfig('myKey', JSON.stringify(data));

// In iframe:
const data = JSON.parse(await eda.sys_Storage.getExtensionUserConfig('myKey'));
```

**Option B:** Both contexts can access `eda` directly — call the same API from either side
```javascript
// In iframe HTML (NOT window.parent.eda):
const info = await eda.dmt_Project.getCurrentProjectInfo();
```

## Communication Protocol

### Port Discovery

The bridge server listens on the first available port in **49620-49629**.
To find the server, scan the range and verify the service identity:

```bash
for port in $(seq 49620 49629); do
  resp=$(curl -s http://127.0.0.1:$port/health 2>/dev/null)
  if echo "$resp" | grep -q '"easyeda-bridge"'; then
    BRIDGE_PORT=$port; break
  fi
done
```

### Handshake

- **HTTP**: `GET /health` returns `{ "service": "easyeda-bridge", "edaConnected": bool, ... }`
- **WebSocket**: On connect, server sends `{ "type": "handshake", "service": "easyeda-bridge" }`
- Clients MUST verify `service === "easyeda-bridge"` before using the connection

### Message Format

JSON messages over WebSocket / HTTP:

| Field | Type | Description |
|-------|------|-------------|
| `type` | `"execute"` \| `"result"` \| `"error"` \| `"ping"` \| `"pong"` \| `"handshake"` | Message type |
| `id` | `string` | Request UUID for matching request/response |
| `code` | `string` | JavaScript code to execute (for `execute` type) |
| `result` | `any` | Execution result (for `result` type) |
| `error` | `string` | Error message (for `error` type) |
| `service` | `string` | Service identifier (for `handshake` type) |
| `timestamp` | `number` | Unix milliseconds |

## Common Patterns

### Project & Board Operations

```javascript
// Get current project info
return await eda.dmt_Project.getCurrentProjectInfo();

// List all boards in project
return await eda.dmt_Board.getAllBoardsInfo();

// Create a new board (optionally link to schematic/PCB)
return await eda.dmt_Board.createBoard();

// Switch to a document tab
await eda.dmt_EditorControl.activateDocument(tabId);
```

### Example: Open a project by name and open its first schematic page

```javascript
const targetProjectName = 'NE555 Circuit';

// 1. Enumerate projects by team/folder and find the target by name
const teams = await eda.dmt_Team.getAllTeamsInfo();
const seenProjectUuid = new Set();
let targetProjectUuid = null;

for (const team of teams || []) {
  const teamProjects = await eda.dmt_Project.getAllProjectsUuid(team.uuid);
  for (const projectUuid of teamProjects || []) {
    if (seenProjectUuid.has(projectUuid)) continue;
    seenProjectUuid.add(projectUuid);

    const info = await eda.dmt_Project.getProjectInfo(projectUuid);
    const name = info?.friendlyName || info?.name || '';
    if (name === targetProjectName) {
      targetProjectUuid = projectUuid;
      break;
    }
  }
  if (targetProjectUuid) break;

  const folderUuids = await eda.dmt_Folder.getAllFoldersUuid(team.uuid);
  for (const folderUuid of folderUuids || []) {
    const folderProjects = await eda.dmt_Project.getAllProjectsUuid(team.uuid, folderUuid);
    for (const projectUuid of folderProjects || []) {
      if (seenProjectUuid.has(projectUuid)) continue;
      seenProjectUuid.add(projectUuid);

      const info = await eda.dmt_Project.getProjectInfo(projectUuid);
      const name = info?.friendlyName || info?.name || '';
      if (name === targetProjectName) {
        targetProjectUuid = projectUuid;
        break;
      }
    }
    if (targetProjectUuid) break;
  }
  if (targetProjectUuid) break;
}

if (!targetProjectUuid) {
  throw new Error(`Project not found: ${targetProjectName}`);
}

// 2. Open the project
const opened = await eda.dmt_Project.openProject(targetProjectUuid);
if (!opened) {
  throw new Error(`Failed to open project: ${targetProjectName}`);
}

// 3. Get the first schematic page and open it
const schematics = await eda.dmt_Schematic.getAllSchematicsInfo();
if (!Array.isArray(schematics) || schematics.length === 0) {
  throw new Error(`No schematics found in project: ${targetProjectName}`);
}

const firstSchematic = schematics[0];
const pages = await eda.dmt_Schematic.getAllSchematicPagesInfo();
const firstPage = (pages || []).find((page) => page.parentSchematicUuid === firstSchematic.uuid)
  || firstSchematic.page?.[0];

if (!firstPage) {
  throw new Error(`No schematic page found in: ${firstSchematic.name}`);
}

const tabId = await eda.dmt_EditorControl.openDocument(firstPage.uuid);

return {
  projectUuid: targetProjectUuid,
  schematicUuid: firstSchematic.uuid,
  pageUuid: firstPage.uuid,
  tabId,
};
```

**Notes:**
- `dmt_Project.getAllProjectsUuid()` is **not** a global no-arg enumerator in practice. To reliably find a project by name, iterate teams first, then folders.
- `openProject(projectUuid)` may discard unsaved changes in the currently opened project. Be careful before calling it.

### PCB Primitive Operations

```javascript
// Get selected primitives
const selected = eda.pcb_SelectControl.getAllSelectedPrimitives_PrimitiveId();

// Create a line on copper layer
// Layer parameter uses EPCB_LayerId enum — see references/enums/EPCB_LayerId.md
await eda.pcb_PrimitiveLine.create(
  "GND",                       // net (string)
  EPCB_LayerId.TOP,            // layer — use enum, NOT raw number
  0,                           // startX (unit: 1mil)
  0,                           // startY (unit: 1mil)
  1000,                        // endX (unit: 1mil)
  0,                           // endY (unit: 1mil)
  10,                          // lineWidth
  false                        // primitiveLock
);

// Modify an existing primitive (async pattern)
const prim = await eda.pcb_PrimitiveComponent.get([id]);
const asyncPrim = prim.toAsync();
asyncPrim.setState_X(newX);
asyncPrim.setState_Y(newY);
asyncPrim.done();
```

### PCB Async Primitive Pattern (IMPORTANT)

For **modifying** PCB/SCH primitives, you must use the async pattern:

```javascript
// 1. Get the primitive
const prim = await eda.pcb_PrimitiveVia.get([viaId]);
// 2. Convert to async mode
const asyncPrim = prim.toAsync();
// 3. Set new values
asyncPrim.setState_X(newX);
asyncPrim.setState_Y(newY);
asyncPrim.setState_Diameter(diameter);
// 4. Apply changes
asyncPrim.done();
```

### Schematic Operations

```javascript
// Get all pages
return await eda.dmt_Schematic.getAllSchematicDocumentsInfo();

// Create a schematic component
// component parameter requires {libraryUuid, uuid} object — NOT a plain string
await eda.sch_PrimitiveComponent.create(
  { libraryUuid: "...", uuid: "device-uuid-from-library" },  // component object
  5000,                        // x (unit: 0.01inch = 10mil)
  5000,                        // y (unit: 0.01inch = 10mil)
  "",                          // subPartName
  0,                           // rotation (degrees, plain number)
  false,                       // mirror
  true,                        // addIntoBom
  true                         // addIntoPcb
);

// Get selected schematic primitives
const ids = eda.sch_SelectControl.getAllSelectedPrimitives_PrimitiveId();
```

### Library Operations

```javascript
// List all libraries in workspace
return await eda.lib_LibrariesList.getAllLibrariesList();

// Search devices
return await eda.lib_Device.search("STM32");

// Get symbol info
return await eda.lib_Symbol.get(symbolUuid);
```

### System Functions

```javascript
// Show toast message
eda.sys_Message.showToastMessage("Operation complete!");

// Show confirm dialog
const confirmed = await eda.sys_Dialog.showConfirmationMessage("Proceed?");

// File system (limited to extension sandbox)
const content = await eda.sys_FileSystem.readFileFromFileSystem(path);
await eda.sys_FileSystem.saveFileToFileSystem(path, content);
```

### 原理图整理、布局与标注（必读）

整理、重排、美化或审查原理图时，先读取并执行[原理图整理规范](references/schematic-cleanup.md)第 0–11 节；第 12–14 节按需启用。只读审查不写入。以下约束优先于规范中的设计建议和后文脚本示例：

1. 只改画法，不改连接、器件、型号、参数或 BOM 公式。已有网络改名、位号重排、跨页迁移及需补器件或改接线的问题只列建议，待用户确认；不猜测未用脚或工程参数。
2. 修改前保存可恢复副本并导出全图基线网表。逐页处理，按第 11 节自查，复核几何和 ERC/DRC，再导出全图网表，按网络名和位号/引脚集合与基线比较，包含跨页连接。逐页报告差异、错误、警告和未验证项。差异必须为 0；有差异立即停止并回退本次改动。无法导出时停止写入，几何检查只能辅助排查，不能认定网表通过。
3. 1 格 = 50 mil = 5 个原理图坐标单位。脚本示例的 32 单位短线和递减至 0 的文字间距不是验收标准；短线按格点规划，文字净距至少 1 格，器件间至少 2 格。空间不足则重排或报告，不降低标准。

### DRC (Design Rule Check)

```javascript
// PCB: boolean pass/fail
const passed = await eda.pcb_Drc.check(true, true, false);

// Schematic: grouped COUNTS only — never per-violation detail
const groups = await eda.sch_Drc.check(false, false, true);
// -> [ { type: 'fatalError', count: 8 }, { type: 'warn', count: 7 } ]
```

`eda.sch_Drc` has exactly **one** method (`check`). There is no `getViolations`, no rule
enumeration, no log hook — verified by walking the prototype chain. `strict` vs relaxed changes
nothing, and repeated calls return identical (stable, not cumulative) counts. Schematic DRC is a
**counter only**; to find *what* is wrong, use the offline geometry audit below.

Two schematic DRC facts that are not in the API docs:

- **An unattached net flag = exactly 1 `fatalError`.** A power/ground symbol that touches no wire
  raises one fatal error each. A wholesale wire rebuild silently orphans them, because
  `sch_PrimitiveWire.create()` rejects zero-length lines (the usual 1-unit anchors).
- **Counts settle asynchronously** and can lag one mutation when several same-net wires are added
  in one snippet.

### Net names, net flags and attributes (schematic)

Three different objects can put a net name on the drawing, and they behave very differently:

| Carrier | API | Notes |
| --- | --- | --- |
| Wire `Name` attribute | `sch_PrimitiveAttribute` | **This is what paints a net label on a wire.** One wire can own several; duplicates appear when the auto-merger joins a stub onto the wire it was drawn against. |
| Net flag (power/ground symbol) | `sch_PrimitiveComponent.createNetFlag(...)` | The glyph itself names the net; it adds no text label of its own. |
| Net port / off-page connector | `sch_PrimitiveNetPort` | Not needed on a single-page sheet. |

Rules learned the hard way:

- **`SCH_PrimitiveAttribute` has no delete.** A duplicate label is removed by
  `modify(attrId, { valueVisible: false })`; `getState_ValueVisible()` is the only visibility
  read-back (there is no `getState_Visible()`).
- **One visible `Name` per wire.** Two tags on one wire keep the netlist correct but read like two
  nets to a human. Deduplicate: keep the tag nearest the pin, hide the rest, and reposition rather
  than hide when the survivor sits on top of text. `scripts/annot-diff.mjs` diffs two netlist
  exports and reports visible tags per net plus any wire still carrying more than one tag.
- **`={Manufacturer Part}` is a live formula, not a value.** Overwriting it with a literal MPN
  destroys the BOM link. Write a `Value` on a *different* attribute, and restore formula attributes
  verbatim.
- **MOVING A POWER FLAG RESETS ITS NET NAME (critical).** `sch_PrimitiveComponent.get([id]) →
  toAsync() → setState_X/Y → done()` re-materialises the symbol **from its library device**. The
  generic power symbol (`Device 760230cc1e2e793a`, Description `Power-5V`) comes back with its
  `Name` and `Global Net Name` attributes reset to the device default — so relocating a 3V3 flag
  silently renames the entire 3.3 V rail to `+5V` **while the glyph still looks like the original
  symbol**. Only the netlist reveals it. After any flag move, rewrite both attributes:

  ```js
  await eda.sch_PrimitiveAttribute.modify(attrNameId,   { value: net, valueVisible: true });
  await eda.sch_PrimitiveAttribute.modify(attrGlobalId, { value: net });
  ```

  `scripts/snippets/sch-flag-rename-fix.js` is the ready-made repair;
  `sch-flag-net-probe.js` prints `getState_Net()` vs `getState_Name()` for every flag so a
  mismatch is obvious, and `sch-flag-detail.js` dumps each flag's attribute ids and stub polylines.
- **A flag sitting on a pin reads as an overlap.** Move every such flag 32 units out along a
  grid-aligned stub (`STUB_LEN = 32`) and hide that stub's own `Name` tag — the flag glyph already
  names the net, so the tag is a duplicate.

### Offline geometry verification (schematic)

`sch_ManufactureData.getNetlistFile()` sometimes returns `undefined` for every format. When that
happens — or whenever you have just moved parts and rewired — verify connectivity from raw geometry
instead of trusting the netlist:

```bash
# 1. dump parts, pins, wires, flags, DRC from the live page
node scripts/eda-exec.mjs scripts/snippets/sch-geometry-dump.js --out geom.json --unwrap

# 2. rebuild the electrical graph offline and compare against a known-good baseline
node scripts/sch-geometry-audit.mjs geom.json --baseline baseline.json
```

The audit fails (exit 1) on: unattached net flags, multi-net (shorted) pins, collinear overlaps, and
any pin that should be connected but is not. See `scripts/README.md` for the full report format and
for `snippets/sch-netflag-anchor.js`, the repair pattern for orphaned flags.

### Module-grouped re-layout (schematic)

Clustered, human-readable layouts are a two-stage **offline** job — never nudge symbols one at a
time over the bridge:

```bash
# 1. plan: group components into named module frames and shelf-pack each frame
node scripts/sch-layout-plan.mjs geom.json modules.json --out plan.json

# 2. emit ordered bridge snippets (A-parts / B-flags / C-wires / Z-texts / Z-chrome)
node scripts/sch-layout-apply.mjs plan.json --out scripts/snippets/gen

# 3. run them in the order listed in scripts/snippets/gen/RUN.txt
```

`modules.json` declares `frames` (x/y/w/h), Chinese `titles`, per-module `designators`, a
`flagNets` id→net override map, and `textHome` for annotation notes. The planner decomposes the page
into **atoms** (a part plus the flags and wires rigidly attached to it) so nothing is ever moved
without its wiring; an atom spanning two modules aborts the plan.

Apply order is mandatory: **parts and flags first, wires last**, and wires are *deleted then
recreated* — EasyEDA merges same-net wires into shared polylines, so `modify(id,{line})` rewrites
unrelated neighbours. Re-verify with the geometry audit + `eda.sch_Drc.check()` afterwards.

### Geometric verification: does it actually *look* right? (schematic)

Electrical audits answer "is it connected". They do **not** answer "is it readable". Two things
routinely look broken to a human while every pin is perfectly connected:

```bash
# symbols colliding / frames not enclosing their contents
node scripts/eda-exec.mjs scripts/snippets/sch-collision-check.js --out col.json --unwrap

# attribute text (designator / value / MPN) colliding
node scripts/eda-exec.mjs scripts/snippets/sch-label-check.js --out labels.json --unwrap

# FREE text (module titles, annotation notes) colliding — the gap the two above cannot see
node scripts/eda-exec.mjs scripts/snippets/sch-text-audit.js --out ta.json --unwrap

# repair: nudge or hide the offending labels
node scripts/eda-exec.mjs scripts/snippets/sch-label-fix.js --out fix.json --unwrap
```

Key numbers to demand: `outsideFrames 0`, `rectOverlaps 0`, `partOverlapsStrict 0`, `labels.overlaps 0`,
`textOverPartStrict 0`, `textOverTextStrict 0`
— but **only after** an independent check, because those numbers are computed by the same code that
assumes the coordinate convention below. A self-consistent checker cannot detect a convention bug:

```bash
# independent proof: asks the EDITOR where primitives are drawn (not a formula)
node scripts/eda-exec.mjs scripts/snippets/sch-frame-verify.js --out verify.json --unwrap
```

`sch-frame-verify.js` uses `eda.dmt_EditorControl.zoomToAllPrimitives()` as the oracle. It reports
`verdict: "FRAMES RENDER ON-SHEET"`, the editor's real bounds, and `coverage` (how many designators
land inside some frame). `deltaTop` / `deltaBottom` of ~3 units between predicted and editor bounds
means the convention below is correct; a *minus* deltaBottom or a negative `view.bottom` means the
frames are mirrored off the sheet regardless of what the stored numbers say.

**Its pass/fail thresholds must be derived from the predicted extent, never hard-coded.** The
checks are `notMirrored`, `reachesPredictedTop` / `reachesPredictedBottom` (within
`slack = 40` of the tallest/shortest frame, which absorbs title and flag overhang), and
`framesInsideSheet` (`maxRenderTop <= 1170`, `minRenderBottom >= 0`). A literal like
`view.top >= 1000` silently starts failing the moment you legitimately shrink the frames — the
frames are then correct and the verifier is stale.

**Frame waste is a separate metric.** `outsideFrames 0` only proves containment; a frame can
contain everything and still be 3× too big. Measure `contentBBox` per frame and demand
`fillPct = contentArea / frameArea` — a healthy module frame lands at 50–75 %. Average fill below
40 % means the frames were laid out by hand from a guess instead of fitted to content + margin.
Fit them with `sch-annot-plan.mjs`: `frame = contentBBox ⊕ MARGIN(30)`, snapped up to the 5-unit
grid, with the row sharing one top edge and `x2` also covering the title width.

**`sch_PrimitiveRectangle` is the biggest trap in the schematic API** — four facts, all
undocumented, all verified empirically:

1. There is **no `getState_X()` / `getState_Y()`**. The origin is `getState_TopLeftX()` /
   `getState_TopLeftY()`. Reading `getState_X()` returns `null`, so a naive dump reports every
   frame at `0,0` and a naive containment check reports everything as inside.
2. **The stored `TopLeftY` is the NEGATIVE of the Y the box renders at, and the two mutation paths
   disagree.** Measured against `zoomToAllPrimitives()` on a live page:
   - `create(x, Y, w, h)` **draws `[Y-h, Y]`** but **stores `TopLeftY = -Y`**.
   - `modify(id, {topLeftY: V})` stores `V` **verbatim**, so it draws `[-(V+h), -V]`.
   - the object `create()` returns reports `+Y`; the object from `getAll()` reports `-Y`.

   Therefore, for any stored rect, **`renderY ∈ [-(TopLeftY+h), -TopLeftY]`** (Y-up: the smaller
   number is the visual top). To *draw* `[y1, y2]`:
   - create → `create(x, y1 + h, w, h)` — pass the **upper** edge, **not** `-y1`;
   - repair → `modify(id, {topLeftY: -y2})` — negate the **lower** edge.

   Note the asymmetry: `create` wants `+y_upper`, `modify` wants `-y_lower`. Both mistakes
   (`create(x, y1, …)` → renders one frame-height too high; `create(x, -y1, …)` → renders at
   negative Y, above the page) were actually shipped, and both kept the stored numbers looking
   plausible while the frames enclosed nothing. **Never compare a raw stored `TopLeftY` against a
   component's `getState_Y()`** — components and texts live in render space, rectangles do not.
3. **`sch_PrimitiveText.create()` does NOT negate Y**; it renders at its argument. Only rectangles
   are mirrored, which is why module titles landed correctly while the frames around them did not.
4. There is **no `getBoundingBox()`** on a component, and `eda.lib_Symbol.getDocumentSource()` is
   in the docs but throws `TypeError` at runtime. Symbol extent can only be approximated by the
   pin bounding box grown by a pad. `sch-collision-check.js` therefore emits two passes —
   `partOverlaps` (PAD 14, conservative) and `partOverlapsStrict` (pad 6, close to the drawn
   body). **Judge real collisions by the strict pass.**

For labels: `getState_FontSize()` returns `null` on most attributes and a sub-unit number
(~`0.0675`) on others, so always fall back to ~10 or every label box collapses to a point and the
checker reports a perfect page. Visibility is split across `getState_ValueVisible()` /
`getState_KeyVisible()` — there is no `getState_Visible()` — and a hidden label still holds real
x/y, so it must be filtered out or it keeps reporting collisions. The common fix is not moving
text at all: `Name` attributes hold `={Manufacturer Part}`, so 16 long MPN strings sit on the
drawing; hiding them (`modify(attrId, { valueVisible: false })`) removes most label overlap while
keeping the symbol and its designator untouched.

#### Free `sch_PrimitiveText` objects (module titles, annotation notes)

The checkers above ignore free texts. `sch-collision-check.js` only compares parts and frames;
`sch-label-check.js` only compares component attributes. A module title like
`④ 主控 STM32F103C8T6` and a note like `K_SNS：4252±5%` are `sch_PrimitiveText` primitives, so
they can sit dead centre on a symbol body forever without any audit flagging it.

```bash
# find free texts that cover a symbol or each other  (read-only)
node scripts/eda-exec.mjs scripts/snippets/sch-text-audit.js --out ta.json --unwrap
# demand textOverPartStrict 0 and textOverTextStrict 0
```

**Measure the box, never compute it.** There is no per-text bbox property, but
`await eda.sch_Primitive.getPrimitivesBBox([textId])` returns the real drawn extent
`{ minX, minY, maxX, maxY }`. Use it. An earlier version of the auditor modelled width as
`chars × 0.55 em`, which is wrong twice over: the same `'MMMMM'` string measured 148.86 at fs 40
(0.744 em/char), and CJK is not exactly 1.0 em either. A character model can be off by a third of
a title width, which is precisely the region where the overlap lives.

**`getState_AlignMode()` is lossy — do not decode it.** `create()` accepts
`ESCH_PrimitiveTextAlignMode` 1..9 and renders it correctly, but once the model settles a fresh
`getAll()` reports a *packed* value:

| create arg | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 |
|---|---|---|---|---|---|---|---|---|---|
| getter | 2 | 4 | 6 | 3 | 5 | 7 | 4 | 6 | 8 |

Value `4` is produced by both `LEFT_MIDDLE` and `RIGHT_TOP`, so the getter cannot recover the
alignment at all. Worse, the columns look like a modulo-3 cycle if you assume
`col=(a-1)%3`, and that reading reports every left-aligned note as centred — it moved a note at
x=55 to a box starting at x=9.4 and hid the very collision the user was complaining about. If you
must reason about alignment, reason about **geometry** (`sch-text-cycle.js` dumps each text with
its measured bbox and `dxMin/dxMax/dyMin/dyMax` relative to the anchor: `dxMin≈0` means left,
`dxMax≈0` means right, `dxMin≈-w/2` means centre).

The write side is trustworthy and worth memorising:

```
1 LEFT_TOP      2 LEFT_MIDDLE   3 LEFT_BOTTOM
4 CENTER_TOP    5 CENTER        6 CENTER_BOTTOM
7 RIGHT_TOP     8 RIGHT_MIDDLE  9 RIGHT_BOTTOM
column = floor((a-1)/3)   row = (a-1) % 3
```

Y is up, so row 0 anchors the ink **top** (`box.y1 = y - h`), row 2 the ink **bottom**
(`box.y1 = y`). A title authored at `frameX + 12` with align 5 and a 226-unit ink width starts at
x = −100, well left of the sheet margin — that is exactly how titles end up half outside the page.

**`modify()` on a text is destructive; reposition by `delete` + `create`.** Measured on a live
page: `modify(id, { alignMode: N })` stores `4N+1` (asked 1 → 5, asked 2 → 9, asked 3 → 13 →
`undefined`), and it **nulls every style field you did not pass** — `fontSize`, `textColor`,
`fontName`, `bold`, `italic`, `underLine`. A pass that only wanted to move titles silently
reverted 22-point bold coloured headings to the default font and re-anchored all thirteen texts to
the right edge. `create()` by contrast round-trips alignMode 1..9 exactly, so:

```js
await eda.sch_PrimitiveText.delete(oldId);
await eda.sch_PrimitiveText.create(x, y, content, rotation, textColor, fontName,
                                   fontSize, bold, italic, underLine, alignMode);
```

`modify(id, { x, y })` **with no other key** is safe and preserves alignment, so once a text is
already correctly anchored, small nudges (respacing notes) should use that form — see
`--xy-only` in `scripts/sch-text-apply.mjs`.

Pipeline used to fix it (all scripts in `scripts/`, temp JSON in the repo root):

```bash
node scripts/eda-exec.mjs scripts/snippets/sch-text-audit.js   --out ta.json  --unwrap
node scripts/eda-exec.mjs scripts/snippets/sch-text-dump-full.js --out tf.json --unwrap
node scripts/sch-text-plan.mjs ta.json --out plan.json              # frames, clusters, free slots
node scripts/sch-text-apply.mjs plan.json ta.json tf.json \
     --out scripts/snippets/gen/text-home.js --align 2              # delete+create
node scripts/eda-exec.mjs scripts/snippets/gen/text-home.js --out apply.json --unwrap
node scripts/sch-text-apply.mjs plan2.json ta.json tf.json \
     --out scripts/snippets/gen/text-respace.js --xy-only           # nudge only
```

Planning rules that actually mattered: assign each text to its frame by the **anchor point**, not
by box overlap (a centre-aligned title spills across the border and gets claimed by the wrong
frame); titles hug the frame's top edge; notes that belong together stay a **cluster** and keep
their relative offsets; place titles first, then notes widest-first; and grade the required
clearance 8 → 4 → 2 → 0 so a dense frame degrades instead of returning "no slot". Note pitch must
exceed the ink height — 12-point notes need ≥13 units or the strict pass still reports
`textOverText`.

**`zoomToAllPrimitives()` returns a Promise.** Must be awaited, and its bounds are inflated by a
margin, so it is a direction oracle (is anything drawn left of the margin? above the frame?) — not
a width measurement. Ink height factor is `LH ≈ 1.02` per line (measured: fs 200 → 204).

## Common Mistakes

### Read API Signatures Carefully (CRITICAL)

**Before calling ANY API method, you MUST read the full signature from `references/` — including parameter types, return type, and remarks.**

AI agents frequently make these errors due to skimming documentation:

**Error 1: Not `await`ing Promise-returning methods**

Almost all EDA API methods return `Promise<T>`. If you forget `await`, you get a Promise object instead of the actual result.

```javascript
// WRONG: Missing await — result is a Promise, not the project info
const project = eda.dmt_Project.getCurrentProjectInfo();
console.log(project); // Promise { <pending> }

// CORRECT: Always await async methods
const project = await eda.dmt_Project.getCurrentProjectInfo();
console.log(project); // { uuid: "...", name: "...", ... }
```

**How to know if a method needs `await`:** Check the return type in the signature. If it says `Promise<...>`, you MUST `await` it.

```typescript
// From references/classes/DMT_Project.md:
getCurrentProjectInfo(): Promise<IDMT_ProjectItem | null>
//                       ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
//                       This is a Promise — you MUST await it
```

**Error 2: Using raw numbers instead of enum values**

Many parameters expect specific enum values. Using wrong numbers silently produces incorrect behavior.

```javascript
// WRONG: What does layer "1" mean? Which copper layer? Signal? Mask?
await eda.pcb_PrimitiveLine.create("GND", 1, 0, 0, 1000, 0, 10, false);

// CORRECT: Use the enum — EPCB_LayerId.TOP is clear and type-safe
// Check references/enums/EPCB_LayerId.md for the correct value
await eda.pcb_PrimitiveLine.create("GND", EPCB_LayerId.TOP, 0, 0, 1000, 0, 10, false);
```

**Always look up enums in `references/enums/` before using numeric constants.**

**Error 3: Assuming parameter types without checking**

Different APIs use different units, different ID formats, and different optional parameter conventions. Never assume.

```javascript
// WRONG: Assuming create() parameters match modify() parameters
// create() and modify() often have DIFFERENT parameter orders/types

// CORRECT: Always read the exact signature for the method you're calling
// Check references/classes/<ClassName>.md for each method's specific signature
```

**Summary — Before every API call:**
1. **Read the signature** — parameter types, return type, all in `references/classes/`
2. **`await` if `Promise`** — check return type for `Promise<...>`
3. **Use enums** — look up in `references/enums/` instead of guessing numbers/strings
4. **Check remarks** — the "备注" section often has critical usage notes

### Coordinate Unit (CRITICAL)

**Different domains use different coordinate units:**

| Domain | Unit | Conversion |
|--------|------|------------|
| **PCB** | 1mil | 1mm ≈ 39.37 units |
| **Schematic** | 0.01inch (10mil) | 1mm ≈ 3.937 units |

**This is the #1 mistake AI agents make.** Mixing up the units will place components incorrectly.

- PCB: 1 unit = 1mil = 0.001 inch = 0.0254 mm
- Schematic: 1 unit = 0.01inch = 10mil = 0.254 mm

If you use the wrong unit, components will be placed **10x too far** from their intended position.

```javascript
// WRONG: thinking unit is 1mil (it's actually 0.01inch = 10mil)
// Placing at x=500 thinking it's 500mil = 0.5inch — but 500 units = 5000mil = 5inch!
await eda.sch_PrimitiveComponent.create({libraryUuid: "...", uuid: "dev-uuid"}, 500, 0, "", 0, false, true, true);

// CORRECT: 50 units = 500mil = 0.5inch (in 0.01inch units)
await eda.sch_PrimitiveComponent.create({libraryUuid: "...", uuid: "dev-uuid"}, 50, 0, "", 0, false, true, true);
```

### Document State (CRITICAL)

**After creating a project, you MUST open it before operating on documents within it.**

When operating on documents, always verify:
1. **Project is opened** — Use `eda.dmt_Project.getCurrentProjectInfo()` to verify
2. **Correct document is active** — Use `eda.dmt_SelectControl.getCurrentDocumentInfo()` to check document type
3. **Document type matches API domain** — PCB APIs require active PCB document, SCH APIs require active Schematic document

```javascript
// WRONG: Assuming operation will work without checking document state
await eda.pcb_PrimitiveLine.create(...); // May fail if no PCB document is open

// CORRECT: Always verify document state first
const project = await eda.dmt_Project.getCurrentProjectInfo();
if (!project) {
  // If you just created a project, you MUST open it before any operations!
  return "Error: No project is currently opened. If you just created a project using dmt_Project.createProject(), you MUST call dmt_Project.openProject(projectPath) to open it first. You cannot operate on documents until a project is opened.";
}

const doc = await eda.dmt_SelectControl.getCurrentDocumentInfo();
if (doc?.documentType !== EDMT_EditorDocumentType.PCB) {
  return "Error: No PCB document is currently active. Please open a PCB document first.";
}

// Now safe to perform PCB operations
await eda.pcb_PrimitiveLine.create(...);
```

**Operating on the wrong document type will return errors or null results.** For example:
- Executing `PCB_*` APIs without an active PCB document (`documentType !== EDMT_EditorDocumentType.PCB`) → error/null
- Executing `SCH_*` APIs without an active Schematic document (`documentType !== EDMT_EditorDocumentType.SCHEMATIC_PAGE`) → error/null

### IFrame Context — Always Use `eda` Directly (CRITICAL)

When writing extension code that creates an iframe via `sys_IFrame.openIFrame()`, the JavaScript code inside the iframe's HTML can access the `eda` global **directly**. Do NOT use `window.parent.eda`.

**Why this matters:**
EasyEDA injects the `eda` object into the iframe's execution context automatically. Standard browser cross-frame patterns (`window.parent`, `parentWindow`, etc.) do NOT apply here and will fail.

```javascript
// WRONG: Using window.parent to reach parent frame's eda object
// This is a common mistake made by AI agents familiar with web iframe patterns
const project = await window.parent.eda.dmt_Project.getCurrentProjectInfo();

// CORRECT: eda is available directly in the iframe context
const project = await eda.dmt_Project.getCurrentProjectInfo();
```

**This applies to ALL code inside `sys_IFrame` iframes:**
- Extension UI panels loaded via `openIFrame()`
- Any HTML file inside the extension package displayed in an iframe

**Rule:** In EasyEDA extensions, whether code runs in the main context or inside an iframe created by `sys_IFrame`, always access the API through `eda.xxx` — never through `window.parent.eda` or any other parent frame accessor.

### Multi-Window Support

When multiple EasyEDA windows are connected to the bridge, you do NOT need to check window selection on every EDA operation. Only check when:
1. **First EDA operation** — Verify which window is active and tell the user
2. **EDA disconnected error** — If bridge returns an error about EDA being disconnected, ask user to select a new window

**Multi-window operations:**
```bash
# List all connected EDA windows
curl http://localhost:49620/eda-windows

# Select a specific window
curl -X POST http://localhost:49620/eda-windows/select \
  -H "Content-Type: application/json" \
  -d '{"windowId": "abc-123-def"}'

# Execute on specific window
curl -X POST http://localhost:49620/execute \
  -H "Content-Type: application/json" \
  -d '{"code": "return await eda.dmt_Project.getCurrentProjectInfo();", "windowId": "abc-123-def"}'
```

If only one EDA window is connected, it's automatically selected as active.

## Debugging Tips & Failure Strategies

### Troubleshooting

1. **Always check health first**: Scan ports 49620-49629 for `{"service":"easyeda-bridge"}`
2. **EDA not connected?**: Ensure bridge extension is loaded in EasyEDA. Download: https://jlc-ext.com/item/oshwhub/run-api-gateway
3. **Timeout errors**: Default 30s timeout. If timeout occurs:
   - Check if the correct project and document are opened (use `dmt_Project.getCurrentProjectInfo()`)
   - If no project is opened, use `dmt_Project.openProject(projectPath)` to open one
   - If no document is active, use `dmt_EditorControl.openDocument(docId)` to open the correct document type (PCB/Schematic)
   - If the document type is wrong (e.g., running PCB APIs on Schematic), switch to the correct document first
   - Complex operations may need code splitting
4. **Check return values**: Many methods return `null` on failure — always validate
5. **Layer numbers**: Use enums from `references/enums/` docs (e.g., `EPCB_LayerId`)
6. **EDA window disconnected**: If you get an error about a window being disconnected, use `GET /eda-windows` to check available windows and `POST /eda-windows/select` to switch to another window
7. **Permission errors**: All API interfaces are controlled by EDA's permission system. If a specific API consistently fails to execute (returns error or null) while other APIs work fine, and you've confirmed the call matches the documentation exactly, it may be **blocked by permissions** — not a code bug. The EDA client may restrict certain operations based on user license, project settings, or document state. Inform the user that the operation may require elevated permissions or a different EDA edition.
8. **Persistent errors?**: If you've verified the API call matches the documentation exactly, ruled out permission issues, and still encounter unexpected errors, consider reporting the issue through official EasyEDA support channels

### Failure Handling Rules

When developing extensions, follow these rules:

| Situation | Action |
|-----------|--------|
| API method does not exist in docs | **Stop immediately** — inform the user the API doesn't exist |
| Signature uncertain after reading docs | **Stop generation** — return to query step and re-read |
| Forbidden browser API detected | **Auto-replace** with `eda.sys_*` alternative |
| Menu ID conflict | Add prefix to differentiate (e.g., `my-plugin-home`, `my-plugin-sch`) |
| Permission blocked | Inform user — may require different EDA edition or license |

**Critical:** Never guess an API signature. If `references/classes/` doesn't document it, it doesn't exist for your use case.

## Workflow for AI Agent

When the user asks you to perform EDA operations:

1. **Understand the task** — What domain? (PCB/SCH/LIB/Project)
2. **Verify document state** — Check `eda.dmt_Project.getCurrentProjectInfo()` and `eda.dmt_SelectControl.getCurrentDocumentInfo()`
3. **Confirm correct document type** — PCB operations need active PCB, SCH operations need active Schematic
4. **Look up API** — Read relevant class docs from `references/`
5. **Check types** — Read enum/interface docs for parameter types
6. **Write code** — Follow the execution context rules above
7. **Execute** — Send via `POST /execute` and check the result
8. **Iterate** — If errors occur, read error messages and adjust

When unsure about an API:
- Search `_quick-reference.md` for method names
- Read the specific class doc for detailed signatures and remarks
- Check interface docs for complex parameter types

## Session Management

### Detecting Topic Changes

The Bridge server consumes system resources while running. If the user has switched to a completely different topic (not related to EasyEDA/EDA/PCB/schematic) **3 consecutive times**, proactively ask if they want to close the Bridge:

> "I notice we've moved on from EasyEDA. The Bridge server is still running in the background. Would you like me to stop it to free up resources?"

**Do NOT close the Bridge automatically** — the user may switch back to EDA work later. Only ask, and close if they confirm.

### Closing the Bridge

If the user confirms they want to stop the Bridge:

```bash
# Find and stop the bridge process
for port in $(seq 49620 49629); do
  pid=$(lsof -ti :$port 2>/dev/null)
  if [ -n "$pid" ]; then
    kill $pid
    echo "Bridge stopped (PID: $pid, Port: $port)"
    break
  fi
done
```
