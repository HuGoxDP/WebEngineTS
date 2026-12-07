import type { Application } from "../Application.ts";
import { BuildInfo, type IEngineBuildInfo } from "../BuildInfo.ts";
import { EngineObject } from "../EngineObject.ts";
import { GameObject } from "../GameObject.ts";
import { TypeRegistry } from "../reflection/TypeRegistry.ts";
import { Scenario } from "../scenario/Scenario.ts";
import { ScenarioBehaviour } from "../scenario/ScenarioBehaviour.ts";
import { SceneManager } from "../SceneManager.ts";
import { SceneSerializer, type SerializedGameObject } from "../serialization/SceneSerializer.ts";
import { Random } from "../math/Random.ts";
import { Rect } from "../math/Rect.ts";
import { Vector2 } from "../math/Vector2.ts";
import { Vector3 } from "../math/Vector3.ts";
import { Input, type InjectedInput } from "../Input.ts";
import { Camera } from "../components/Camera.ts";
import type { Transform } from "../Transform.ts";
import { Renderer } from "../rendering/Renderer.ts";
import { EventSystem } from "../ui/EventSystem.ts";
import { Selectable } from "../ui/Selectable.ts";
import { UIBehaviour } from "../ui/UIBehaviour.ts";
import { Time } from "../Time.ts";
import { Debug, type LogEntry } from "./Debug.ts";
import { HostLock } from "./HostLock.ts";
import { MemoryProfiler, type MemoryReport } from "./MemoryProfiler.ts";

export type BridgeErrorCode = "no-app" | "not-found" | "no-frame" | "locked" | "error" | "bad-args" | "capped" | "not-supported";

/** Every bridge method answers with this and never throws. `truncated` is set when a limit cut the answer short. */
export type R<T> =
    | { ok: true; value: T; truncated?: boolean }
    | { ok: false; code: BridgeErrorCode; message: string };

/** One object of the scene tree. `id` is the hierarchy path, the address `get` takes. */
export type TreeNode = {
    id: string;
    /** Session address, `n<instance id>`; stable when siblings come and go. */
    ref: string;
    name: string;
    path: string;
    active: boolean;
    components: string[];
    /** Absent at the depth cut or on a leaf. */
    children?: TreeNode[];
    /** Children exist but were left out (depth or limit). */
    truncated?: boolean;
    /** Reading this object threw; the other fields are what could be read. */
    error?: string;
};

export type Pose = { position: [number, number, number]; rotation: [number, number, number, number]; scale: [number, number, number] };

export type QueryHit = { ref: string; path: string; name: string; components: string[] };

export type BridgeQuery = {
    name?: string;
    match?: "exact" | "prefix" | "contains";
    /** Component type names the object must all have. */
    with?: string[];
    /** Component type names the object must have none of. */
    without?: string[];
    /** Compared with the object's own active flag, like `TreeNode.active`. */
    active?: boolean;
    limit?: number;
};

export type ClickResult = { clicked: boolean; reason?: "inactive" | "not-interactable" | "covered" | "not-ui"; at: { x: number; y: number } };
export type VisibleHit = { ref: string; path: string; rect: { x: number; y: number; w: number; h: number }; depth: number };
export type CaptureOptions = { camera?: string; object?: string; width?: number; height?: number; type?: "png" | "jpeg" };
export type CaptureResult = { dataUrl: string; width: number; height: number };

/** The read-only surface a host opens and an external driver queries. Version 1. */
export type WebEngineBridgeV1 = {
    readonly version: 1;
    /** Capabilities added since v1, so a driver can ask instead of guessing. */
    readonly features: readonly string[];
    tree(opts?: { depth?: number; limit?: number }): R<TreeNode[]>;
    /** `idOrRef` is a hierarchy path or an `n<id>` ref. */
    get(idOrRef: string): R<SerializedGameObject & { ref: string; parent: string | null; activeInHierarchy: boolean; world: Pose }>;
    query(q?: BridgeQuery): R<QueryHit[]>;
    /** The running scenario's class and public fields (depth 2, cycles cut, size capped). */
    scenario(): R<{ class: string; fields: Record<string, unknown> }>;
    logs(sinceSeq?: number): R<ReturnType<typeof Debug.capture.read>>;
    /** The whole frame as a data URL (legacy form); with options, one camera's view or one object cropped from the frame, scaled to fit `width` x `height` (default 512, at most 2048). */
    capture(type?: "png" | "jpeg"): Promise<R<string>>;
    capture(opts: CaptureOptions): Promise<R<CaptureResult>>;
    memory(): R<MemoryReport>;
    types(): R<string[]>;
    build(): R<IEngineBuildInfo>;
    /** Stops the wall-clock loop; idempotent. `frame` is `Time.frameCount`. */
    pause(): R<{ frame: number }>;
    /** Restarts the wall-clock loop; idempotent. */
    resume(): R<{ frame: number }>;
    /**
     * While paused, runs `n` whole frames (0..10000) of `dt` seconds (default `Time.fixedDeltaTime`, at most `Time.maximumDeltaTime`), rendering each.
     * A throwing frame ends the batch: `ran` counts frames started, `error.frame` is that frame's `Time.frameCount`.
     */
    step(n: number, dt?: number): R<{ frame: number; ran: number; error?: { frame: number; message: string; stack?: string } }>;
    /** Reads, or with `x >= 0` sets, `Time.timeScale`. */
    timeScale(x?: number): R<{ timeScale: number }>;
    /** Seeds `Random`; the sequence then repeats. */
    seed(s: number): R<{ seed: number }>;
    /**
     * Queues up to 1000 synthetic events, applied at the start of the next frame (also under `pause` + `step`).
     * `key` is a `KeyCode` value ("Space", "KeyW"); `x`/`y` are canvas-relative pixels; `dy` is in wheel notches, up positive.
     */
    input(events: InjectedInput[]): R<{ queued: number }>;
    /**
     * Presses and releases the UI element at `idOrRef` through the real EventSystem: pointer to its centre, down, one frame, up, one frame.
     * Needs the loop paused. A refusal is `clicked: false` with the reason and sends no event.
     */
    click(idOrRef: string): R<ClickResult>;
    /** Objects with a renderer that `camera` (default main) sees, nearest first, with screen boxes in canvas-relative pixels. */
    visible(opts?: { camera?: string; limit?: number }): R<VisibleHit[]>;
};

const _GLOBAL = "__webengine_bridge__";
const _DEFAULT_LIMIT = 5000;
const _MAX_LIMIT = 20_000;
const _QUERY_LIMIT = 100;
const _STEP_CAP = 10_000;
const _FIELD_DEPTH = 2;
const _FIELD_KEYS = 200;
const _FIELD_ITEMS = 50;
const _FIELD_STRING = 200;
const _FIELD_NODES = 500;
const _REF = /^n\d+$/;
const _INPUT_CAP = 1000;
const _CAPTURE_CAP = 2048;
const _CAPTURE_DEFAULT = 512;
const _VISIBLE_LIMIT = 100;

const _ok = <T>(value: T, truncated?: boolean): R<T> => (truncated ? { ok: true, value, truncated } : { ok: true, value });
const _fail = (code: BridgeErrorCode, message: string): { ok: false; code: BridgeErrorCode; message: string } => ({ ok: false, code, message });
const _msg = (e: unknown): string => (e instanceof Error ? `${e.name}: ${e.message}` : String(e));

/** `%`, `/` and `[` in a name would break the path grammar. */
const _esc = (name: string): string => name.replace(/[%/[]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0"));
const _unesc = (s: string): string => s.replace(/%(25|2F|5B)/g, (_m, h: string) => String.fromCharCode(parseInt(h, 16)));

function _safe<T>(fn: () => R<T>): R<T> {
    if (!HostLock.isOpen) return _fail("locked", "the runtime bridge is closed (the host did not open it).");
    try {
        return fn();
    } catch (e) {
        return _fail("error", _msg(e));
    }
}

function _app(): Application | null {
    return ((globalThis as Record<string, unknown>).__webengine_application__ as Application | null | undefined) ?? null;
}

function _children(go: GameObject): GameObject[] {
    const t = go.transform;
    const out: GameObject[] = [];
    for (let i = 0; i < t.childCount; i++) out.push(t.getChild(i).gameObject);
    return out;
}

/** Path segments for a sibling group: the name, plus `[k]` when several share it. */
function _segments(names: string[]): string[] {
    const total = new Map<string, number>();
    for (const n of names) total.set(n, (total.get(n) ?? 0) + 1);
    const seen = new Map<string, number>();
    return names.map(n => {
        const k = seen.get(n) ?? 0;
        seen.set(n, k + 1);
        return _esc(n) + (total.get(n)! > 1 ? `[${k}]` : "");
    });
}

function _nameOf(go: GameObject): string {
    try { return go.name; } catch { return "?"; }
}

const _ref = (go: GameObject): string => "n" + go.getInstanceID();

function _typeNames(go: GameObject): string[] {
    return go.getAllComponents().map(c => TypeRegistry.getTypeName(c) ?? c.constructor.name);
}

function _node(go: GameObject, path: string, depthLeft: number, budget: { left: number; cut: boolean }): TreeNode {
    const node: TreeNode = { id: path, ref: _ref(go), name: "?", path, active: false, components: [] };
    try {
        node.name = go.name;
        node.active = go.activeSelf;
        node.components = _typeNames(go).filter(n => n !== "Transform");
        const kids = _children(go);
        if (kids.length === 0) return node;
        if (depthLeft <= 0) { node.truncated = budget.cut = true; return node; }
        const names = kids.map(_nameOf);
        const segs = _segments(names);
        node.children = [];
        for (let i = 0; i < kids.length; i++) {
            if (budget.left <= 0) { node.truncated = budget.cut = true; break; }
            budget.left--;
            node.children.push(_node(kids[i], `${path}/${segs[i]}`, depthLeft - 1, budget));
        }
    } catch (e) {
        node.error = _msg(e);
    }
    return node;
}

function _find(path: string): GameObject | null {
    if (!path) return null;
    let level: GameObject[] = SceneManager.activeScene.getRootGameObjects();
    let found: GameObject | null = null;
    for (const seg of path.split("/")) {
        const m = /^(.*?)(?:\[(\d+)\])?$/.exec(seg)!;
        const name = _unesc(m[1]);
        const k = m[2] ? Number(m[2]) : 0;
        found = level.filter(g => _nameOf(g) === name)[k] ?? null;
        if (!found) return null;
        level = _children(found);
    }
    return found;
}

function _byRef(ref: string): GameObject | null {
    if (!_REF.test(ref)) return null;
    const o = EngineObject.getObjectByInstanceID(Number(ref.slice(1)));
    return o instanceof GameObject ? o : null;
}

const _strs = (v: unknown): v is string[] => Array.isArray(v) && v.every(x => typeof x === "string");

/** Visits every object depth-first with its path; `visit` returns false to stop. */
function _walk(visit: (go: GameObject, path: string) => boolean): void {
    const go = (list: GameObject[], prefix: string): boolean => {
        const segs = _segments(list.map(_nameOf));
        for (let i = 0; i < list.length; i++) {
            const path = prefix + segs[i];
            if (!visit(list[i], path) || !go(_children(list[i]), path + "/")) return false;
        }
        return true;
    };
    go(SceneManager.activeScene.getRootGameObjects(), "");
}

function _query(q: BridgeQuery | undefined): R<QueryHit[]> {
    const o = q ?? {};
    const mode = o.match ?? "exact";
    if (typeof o !== "object" || (o.name !== undefined && typeof o.name !== "string")
        || !["exact", "prefix", "contains"].includes(mode)
        || (o.with !== undefined && !_strs(o.with)) || (o.without !== undefined && !_strs(o.without))
        || (o.active !== undefined && typeof o.active !== "boolean")) {
        return _fail("error", "invalid query: name/match/with/without/active have the wrong type.");
    }
    const limit = typeof o.limit === "number" && o.limit >= 1 ? Math.min(Math.floor(o.limit), _MAX_LIMIT) : _QUERY_LIMIT;
    const hits: QueryHit[] = [];
    let cut = false;
    _walk((go, path) => {
        try {
            const name = go.name;
            if (o.name !== undefined && !(mode === "exact" ? name === o.name : mode === "prefix" ? name.startsWith(o.name) : name.includes(o.name))) return true;
            if (o.active !== undefined && go.activeSelf !== o.active) return true;
            const types = _typeNames(go);
            if (o.with?.some(t => !types.includes(t)) || o.without?.some(t => types.includes(t))) return true;
            if (hits.length >= limit) return !(cut = true);
            hits.push({ ref: _ref(go), path, name, components: types.filter(n => n !== "Transform") });
        } catch { /* an unreadable object cannot match */ }
        return true;
    });
    return _ok(hits, cut);
}

type FieldBudget = { nodes: number; cut: boolean };

function _field(v: unknown, depth: number, seen: Set<object>, b: FieldBudget): unknown {
    if (v === null || v === undefined || typeof v === "boolean") return v ?? null;
    if (typeof v === "number") return Number.isFinite(v) ? v : String(v);
    if (typeof v === "bigint") return v.toString();
    if (typeof v === "string") return v.length > _FIELD_STRING ? (b.cut = true, v.slice(0, _FIELD_STRING) + "...") : v;
    if (typeof v === "function" || typeof v === "symbol") return undefined;
    if (v instanceof GameObject) return `[GameObject ${_ref(v)}]`;
    if (v instanceof EngineObject) return `[${v.constructor.name}]`;
    const obj = v as Record<string, unknown>;
    if (seen.has(obj)) return "[Circular]";
    if (b.nodes-- <= 0) return (b.cut = true, "[Truncated]");
    const isArr = Array.isArray(obj);
    if (depth >= _FIELD_DEPTH) return isArr ? `[Array(${obj.length})]` : `[${obj.constructor?.name ?? "Object"}]`;
    seen.add(obj);
    try {
        if (isArr) {
            if (obj.length > _FIELD_ITEMS) b.cut = true;
            return obj.slice(0, _FIELD_ITEMS).map(x => _field(x, depth + 1, seen, b) ?? null);
        }
        return _fields(obj, depth + 1, seen, b);
    } finally {
        seen.delete(obj);
    }
}

const _isPrivate = (k: string): boolean => k.startsWith("_");

let _baseKeys: ReadonlySet<string> | undefined;
/** Own fields a bare engine behaviour carries; everything else on a scenario behaviour is the author's state. */
const _engineKeys = (): ReadonlySet<string> => (_baseKeys ??= new Set(Object.keys(new ScenarioBehaviour())));

function _fields(obj: object, depth: number, seen: Set<object>, b: FieldBudget, hidden: (k: string) => boolean = _isPrivate): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    let n = 0;
    for (const k of Object.keys(obj)) {
        if (hidden(k)) continue;
        if (n++ >= _FIELD_KEYS) { b.cut = true; break; }
        try {
            const val = _field((obj as Record<string, unknown>)[k], depth, seen, b);
            if (val !== undefined) out[k] = val;
        } catch (e) {
            out[k] = `[unreadable: ${_msg(e)}]`;
        }
    }
    return out;
}

const _arr3 = (v: { x: number; y: number; z: number }): [number, number, number] => [v.x, v.y, v.z];

function _pose(go: GameObject): Pose {
    const t = go.transform, r = t.rotation;
    return { position: _arr3(t.position), rotation: [r.x, r.y, r.z, r.w], scale: _arr3(t.lossyScale) };
}

async function _dataUrl(blob: Blob): Promise<string> {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return `data:${blob.type || "application/octet-stream"};base64,${btoa(bin)}`;
}

const _goOf = (idOrRef: unknown): GameObject | null => (typeof idOrRef === "string" ? (_find(idOrRef) ?? _byRef(idOrRef)) : null);

type Box = { x0: number; y0: number; x1: number; y1: number; depth: number };

/** Screen box of the visible renderers among `gos` as `cam` sees them; null when none is in front of the camera. */
function _boxOf(gos: GameObject[], cam: Camera): Box | null {
    const box: Box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, depth: Infinity };
    for (const go of gos) {
        if (!go.activeInHierarchy || (cam.cullingMask & (1 << go.layer)) === 0) continue;
        for (const r of go.getAllComponents()) {
            if (!(r instanceof Renderer) || !r.isVisible || r.localBounds.isEmpty()) continue;
            const b = r.bounds, lo = b.min, hi = b.max;
            let seen = false;
            for (let i = 0; i < 8; i++) {
                const p = cam.worldToScreenPoint(new Vector3(i & 1 ? hi.x : lo.x, i & 2 ? hi.y : lo.y, i & 4 ? hi.z : lo.z));
                if (!(p.z > 0)) continue;
                seen = true;
                box.x0 = Math.min(box.x0, p.x); box.x1 = Math.max(box.x1, p.x);
                box.y0 = Math.min(box.y0, p.y); box.y1 = Math.max(box.y1, p.y);
            }
            if (seen) box.depth = Math.min(box.depth, cam.worldToScreenPoint(b.center).z);
        }
    }
    return box.x1 >= box.x0 ? box : null;
}

const _onScreen = (b: Box, cam: Camera): boolean => b.x1 > 0 && b.y1 > 0 && b.x0 < cam.pixelWidth && b.y0 < cam.pixelHeight;

function _subtree(go: GameObject): GameObject[] {
    const out: GameObject[] = [];
    const add = (g: GameObject): void => { out.push(g); _children(g).forEach(add); };
    add(go);
    return out;
}

/** The UI element a click on `go` means: its control, else any UI component. */
function _uiOf(go: GameObject): UIBehaviour | null {
    const ui = go.getAllComponents().filter((c): c is UIBehaviour => c instanceof UIBehaviour);
    return ui.find(c => c instanceof Selectable) ?? ui[0] ?? null;
}

/** Centre of the element in canvas-relative screen pixels, the space `Input.mousePosition` uses. */
function _centre(ui: UIBehaviour): { x: number; y: number } {
    const r = ui.rectTransform.getScreenRect(new Rect());
    const p = new Vector2(r.x + r.width / 2, r.y + r.height / 2);
    ui.canvas?.canvasToScreenPoint(p, p);
    return { x: p.x, y: p.y };
}

function _within(hit: UIBehaviour, target: UIBehaviour): boolean {
    for (let t: Transform | null = hit.transform; t; t = t.parent) if (t === target.transform) return true;
    return false;
}

function _click(app: Application, idOrRef: string): R<ClickResult> {
    const go = _goOf(idOrRef);
    if (!go) return _fail("not-found", `no object at "${String(idOrRef)}".`);
    if (!app._isHostPaused) return _fail("not-supported", "click needs the loop paused: call pause first.");
    const ui = _uiOf(go);
    if (!ui) return _ok({ clicked: false, reason: "not-ui", at: { x: 0, y: 0 } });
    const at = _centre(ui);
    const refuse = (reason: NonNullable<ClickResult["reason"]>): R<ClickResult> => _ok({ clicked: false, reason, at });
    if (!go.activeInHierarchy || !ui.isActiveAndEnabled) return refuse("inactive");
    if (ui instanceof Selectable ? !ui.isInteractable() : !ui._groupInteractable()) return refuse("not-interactable");
    const surface = (app as { canvas?: { clientWidth?: number; clientHeight?: number } }).canvas;
    const w = surface?.clientWidth ?? 0, h = surface?.clientHeight ?? 0;
    if (!Number.isFinite(at.x + at.y) || (w > 0 && h > 0 && (at.x < 0 || at.y < 0 || at.x > w || at.y > h))) {
        return _fail("not-supported", "the element's centre is outside the canvas.");
    }
    const hit = EventSystem._probe(new Vector2(at.x, at.y));
    if (!hit || !_within(hit, ui)) return refuse("covered");

    const dt = Time.fixedDeltaTime;
    Input._inject([{ type: "pointermove", ...at }, { type: "pointerdown", ...at }]);
    const down = app._hostStep(1, dt);
    Input._inject([{ type: "pointerup", ...at }]);
    const up = app._hostStep(1, dt);
    const error = down.error ?? up.error;
    return error ? _fail("error", error.message) : _ok({ clicked: true, at });
}

const _cameraFor = (id: string | undefined): Camera | null => (id === undefined ? Camera.main : _goOf(id)?.getComponent(Camera) ?? null);

function _visible(opts: { camera?: string; limit?: number } | undefined): R<VisibleHit[]> {
    if (opts !== undefined && (typeof opts !== "object" || opts === null || (opts.camera !== undefined && typeof opts.camera !== "string"))) {
        return _fail("bad-args", "opts must be { camera?: string, limit?: number }.");
    }
    const cam = _cameraFor(opts?.camera);
    if (!cam) return _fail("not-found", opts?.camera === undefined ? "no active camera." : `no camera at "${opts.camera}".`);
    const limit = typeof opts?.limit === "number" && opts.limit >= 1 ? Math.min(Math.floor(opts.limit), _MAX_LIMIT) : _VISIBLE_LIMIT;
    const hits: VisibleHit[] = [];
    _walk((go, path) => {
        const b = _boxOf([go], cam);
        if (b && _onScreen(b, cam)) hits.push({ ref: _ref(go), path, rect: { x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0 }, depth: b.depth });
        return true;
    });
    hits.sort((a, c) => a.depth - c.depth);
    return _ok(hits.slice(0, limit), hits.length > limit);
}

type CropPlan = { crop?: { x: number; y: number; w: number; h: number }; maxWidth: number; maxHeight: number };

function _cropPlan(o: CaptureOptions): R<CropPlan> {
    const dims = [o.width, o.height];
    if (dims.some(v => v !== undefined && (typeof v !== "number" || !(v >= 1)))) return _fail("bad-args", "width and height must be numbers >= 1.");
    if (dims.some(v => v !== undefined && v > _CAPTURE_CAP)) return _fail("capped", `width and height are at most ${_CAPTURE_CAP}.`);
    if ((o.camera !== undefined && typeof o.camera !== "string") || (o.object !== undefined && typeof o.object !== "string")) {
        return _fail("bad-args", "camera and object must be paths or refs.");
    }
    const cam = _cameraFor(o.camera);
    if (!cam) return _fail("not-found", o.camera === undefined ? "no active camera." : `no camera at "${o.camera}".`);
    const [w, h] = dims;
    const size = { maxWidth: w ?? (h === undefined ? _CAPTURE_DEFAULT : Infinity), maxHeight: h ?? (w === undefined ? _CAPTURE_DEFAULT : Infinity) };
    if (o.object !== undefined) {
        const go = _goOf(o.object);
        if (!go) return _fail("not-found", `no object at "${o.object}".`);
        const b = _boxOf(_subtree(go), cam);
        if (!b || !_onScreen(b, cam)) return _fail("not-supported", "the object is not on screen.");
        const x = Math.max(0, b.x0), y = Math.max(0, b.y0);
        return _ok({ ...size, crop: { x, y, w: Math.min(cam.pixelWidth, b.x1) - x, h: Math.min(cam.pixelHeight, b.y1) - y } });
    }
    const vp = cam.viewport;
    if (o.camera === undefined || !(vp.width > 0 && vp.height > 0)) return _ok(size);
    const sw = cam.pixelWidth / vp.width, sh = cam.pixelHeight / vp.height;
    return _ok({ ...size, crop: { x: vp.x * sw, y: (1 - vp.y - vp.height) * sh, w: cam.pixelWidth, h: cam.pixelHeight } });
}

async function _captureWith(o: CaptureOptions): Promise<R<CaptureResult>> {
    const plan = _safe<CropPlan>(() => {
        if (!_app()) return _fail("no-app", "no running application.");
        if (typeof o !== "object" || o === null) return _fail("bad-args", "capture options must be an object.");
        if (Time.frameCount === 0) return _fail("no-frame", "the scenario has not rendered a frame yet.");
        return _cropPlan(o);
    });
    if (!plan.ok) return plan;
    try {
        const r = await _app()!._captureSized({ type: o.type === "jpeg" ? "image/jpeg" : "image/png", ...plan.value });
        return _ok({ dataUrl: await _dataUrl(r.blob), width: r.width, height: r.height });
    } catch (e) {
        return _fail("error", _msg(e));
    }
}

const _bridge: WebEngineBridgeV1 = Object.freeze({
    version: 1 as const,
    features: Object.freeze(["query", "ref", "pose", "scenario", "time", "random", "input", "click", "visible", "capture2"]),

    tree(opts?: { depth?: number; limit?: number }): R<TreeNode[]> {
        return _safe(() => {
            if (!_app()) return _fail("no-app", "no running application.");
            const depth = typeof opts?.depth === "number" && opts.depth >= 0 ? Math.floor(opts.depth) : Infinity;
            const limit = typeof opts?.limit === "number" && opts.limit >= 1 ? Math.min(Math.floor(opts.limit), _MAX_LIMIT) : _DEFAULT_LIMIT;
            const roots = SceneManager.activeScene.getRootGameObjects();
            const segs = _segments(roots.map(_nameOf));
            const budget = { left: limit, cut: false };
            const out: TreeNode[] = [];
            for (let i = 0; i < roots.length && budget.left > 0; i++) {
                budget.left--;
                out.push(_node(roots[i], segs[i], depth, budget));
            }
            return _ok(out, out.length < roots.length || budget.cut);
        });
    },

    get(idOrRef: string) {
        return _safe(() => {
            if (!_app()) return _fail("no-app", "no running application.");
            const go = typeof idOrRef === "string" ? (_find(idOrRef) ?? _byRef(idOrRef)) : null;
            if (!go) return _fail("not-found", `no object at "${String(idOrRef)}".`);
            const parent = go.transform.parent;
            return _ok({
                ...SceneSerializer.serializeGameObject(go),
                ref: _ref(go),
                parent: parent ? _ref(parent.gameObject) : null,
                activeInHierarchy: go.activeInHierarchy,
                world: _pose(go),
            });
        });
    },

    query(q?: BridgeQuery): R<QueryHit[]> {
        return _safe(() => (_app() ? _query(q) : _fail("no-app", "no running application.")));
    },

    scenario(): R<{ class: string; fields: Record<string, unknown> }> {
        return _safe(() => {
            const b = Scenario.current?._entryBehaviour;
            if (!b) return _fail("not-found", "no scenario behaviour is running.");
            const budget: FieldBudget = { nodes: _FIELD_NODES, cut: false };
            const engine = _engineKeys();
            const fields = _fields(b, 0, new Set([b]), budget, k => engine.has(k));
            return _ok({ class: b.constructor.name, fields }, budget.cut);
        });
    },

    logs(sinceSeq?: number): R<ReturnType<typeof Debug.capture.read>> {
        return _safe(() => _ok(Debug.capture.read(sinceSeq)));
    },

    capture: (async (arg: "png" | "jpeg" | CaptureOptions = "png"): Promise<R<string> | R<CaptureResult>> => {
        if (typeof arg === "object" && arg !== null) return _captureWith(arg);
        const type = arg;
        const gate = _safe<string>(() => {
            if (!_app()) return _fail("no-app", "no running application.");
            if (Time.frameCount === 0) return _fail("no-frame", "the scenario has not rendered a frame yet.");
            return _ok("");
        });
        if (!gate.ok) return gate;
        try {
            const blob = await _app()!.captureFrame({ type: type === "jpeg" ? "image/jpeg" : "image/png" });
            return _ok(await _dataUrl(blob));
        } catch (e) {
            return _fail("error", _msg(e));
        }
    }) as WebEngineBridgeV1["capture"],

    memory(): R<MemoryReport> {
        return _safe(() => _ok(MemoryProfiler.snapshot()));
    },

    pause(): R<{ frame: number }> {
        return _safe(() => {
            const app = _app();
            if (!app) return _fail("no-app", "no running application.");
            if (!app._hostPause()) return _fail("not-supported", "the loop is not running.");
            return _ok({ frame: Time.frameCount });
        });
    },

    resume(): R<{ frame: number }> {
        return _safe(() => {
            const app = _app();
            if (!app) return _fail("no-app", "no running application.");
            app._hostResume();
            return _ok({ frame: Time.frameCount });
        });
    },

    step(n: number, dt?: number) {
        return _safe(() => {
            const app = _app();
            if (!app) return _fail("no-app", "no running application.");
            if (!Number.isInteger(n) || n < 0) return _fail("bad-args", "n must be an integer >= 0.");
            if (n > _STEP_CAP) return _fail("capped", `n is at most ${_STEP_CAP}.`);
            const delta = dt === undefined ? Time.fixedDeltaTime : dt;
            if (typeof delta !== "number" || !(delta >= 0) || delta > Time.maximumDeltaTime) {
                return _fail("bad-args", `dt must be a number in [0, ${Time.maximumDeltaTime}] seconds.`);
            }
            if (!app._isHostPaused) return _fail("not-supported", "step needs the loop paused: call pause first.");
            const { ran, error } = app._hostStep(n, delta);
            return _ok(error ? { frame: Time.frameCount, ran, error } : { frame: Time.frameCount, ran });
        });
    },

    timeScale(x?: number): R<{ timeScale: number }> {
        return _safe(() => {
            if (x !== undefined) {
                if (typeof x !== "number" || !Number.isFinite(x) || x < 0) return _fail("bad-args", "timeScale must be a finite number >= 0.");
                Time.timeScale = x;
            }
            return _ok({ timeScale: Time.timeScale });
        });
    },

    seed(s: number): R<{ seed: number }> {
        return _safe(() => {
            if (typeof s !== "number" || !Number.isFinite(s)) return _fail("bad-args", "seed must be a finite number.");
            Random.seed(s);
            return _ok({ seed: s });
        });
    },

    input(events: InjectedInput[]): R<{ queued: number }> {
        return _safe(() => {
            if (!_app()) return _fail("no-app", "no running application.");
            if (Array.isArray(events) && events.length > _INPUT_CAP) return _fail("capped", `at most ${_INPUT_CAP} events per call.`);
            const bad = Input._inject(events);
            return bad ? _fail("bad-args", bad) : _ok({ queued: events.length });
        });
    },

    click(idOrRef: string): R<ClickResult> {
        return _safe(() => {
            const app = _app();
            return app ? _click(app, idOrRef) : _fail("no-app", "no running application.");
        });
    },

    visible(opts?: { camera?: string; limit?: number }): R<VisibleHit[]> {
        return _safe(() => (_app() ? _visible(opts) : _fail("no-app", "no running application.")));
    },

    types(): R<string[]> {
        return _safe(() => _ok([...TypeRegistry.all]));
    },

    build(): R<IEngineBuildInfo> {
        return _safe(() => _ok({ ...BuildInfo }));
    },
});

/**
 * Host-opened, read-only window onto a running scenario for an external driver (tests, AI tooling).
 * Closed by default; a scenario can never open it (see {@link HostLock}).
 */
export class RuntimeBridge {
    /**
     * Opens the lock and publishes `globalThis.__webengine_bridge__` once (non-writable, non-configurable; it reads the current app, so it survives dispose/reload). Call it before the scenario loads.
     * Returns false, with a warning, once scenario code is running.
     */
    public static enable(): boolean {
        if (!HostLock.open()) {
            console.warn("[RuntimeBridge] enable refused: the host lock is frozen (scenario code is running or the player froze it).");
            return false;
        }
        if (!(_GLOBAL in globalThis)) {
            Object.defineProperty(globalThis, _GLOBAL, { value: _bridge, writable: false, configurable: false, enumerable: false });
        }
        return true;
    }

    /** Host or player: freezes the lock as it is, so no later code can open it. Harmless if called by a scenario. */
    public static lockHost(): void {
        HostLock.freeze();
    }
}

export type { LogEntry };
