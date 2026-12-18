import { type PublishedBike, currentBike, loadBikeIndex } from '../scene/bikes';
import { viewForPoint } from '../scene/camera';
import { shouldAutoOrient } from '../scene/orient';
import { type CaptureBundle, bundleNameOf, captureModelRef, looksLikeZip, readCaptureBundle, sceneFromCapture } from '../scene/capture';
import { DEPTH_HINT, isDoubleTap, captureSummary, distance, nearestHotspot, presentLede, resolveModelUrl, slugify, wrapStep } from '../scene/helpers';
import { type CachedCapture, type CaptureCache, formatBytes } from '../scene/captureCache';
import {
  DEFAULT_SNAPSHOT_SCALE,
  EXPORT_BACKGROUNDS,
  EXPORT_BACKGROUND_LABEL,
  type ExportBackground,
  SNAPSHOT_SCALES,
  TURNTABLE_SECONDS,
  exportBackdrop,
  snapshotFileName,
  snapshotSize,
  turntableFileName,
  videoExtension,
  videoMimeType,
  videoSize,
} from '../scene/exportMedia';
import { KIOSK_DEFAULTS } from '../scene/kiosk';
import { type RankTarget, type RankedPhoto, rankPhotos } from '../scene/photos';
import {
  type BikeReview,
  REVIEW_COPY_BLOCKED,
  REVIEW_HINT,
  REVIEW_LOAD_HINT,
  REVIEW_MODE_TOAST,
  REVIEW_NOT_SAVED,
  type ReviewMark,
  isReviewJson,
  loadMarks,
  markPins,
  mergeMarks,
  newMark,
  parseReview,
  reviewCopiedMessage,
  reviewFileName,
  reviewLoadedMessage,
  reviewOf,
  saveReview,
} from '../scene/review';
import {
  ANNOTATION_KINDS,
  type Annotation,
  type AnnotationKind,
  BACKGROUND_MODES,
  type BackgroundMode,
  type BikeScene,
  type CameraView,
  type Hotspot,
  type ModelRef,
  type SpecRow,
  type Vec3,
  emptyScene,
  formatFromFilename,
  parseScene,
} from '../scene/schema';
import { cleanSpecs, specsForEdit } from '../scene/specs';
import { type Published, type SharePackageInput, type ViewParams, loadPublishedScene, publishedPhotoUrls, readViewParams, shareOption, withSceneParam } from '../scene/share';
import type { KeyValueStorage, SceneStore } from '../scene/store';
import { requestPersistence } from '../storage/backends';
import { sourceToModelRoot } from '../viewer/captureSpace';
import { centerOnGround, loadModel, loadWarnings } from '../viewer/loaders';
import { PinLayer } from '../viewer/pins';
import type { Viewer } from '../viewer/Viewer';
import { download, h } from './dom';
import { AREA_CROP_NOTE, AUTO_ORIENT_NOTE, ModelTools } from './modelTools';
import { PhotoLibrary } from './photoLibrary';
import { markdownBlock } from './markdown';
import { type PhotoSource, Lightbox, filmstrip } from './photoViewer';
import { PresentView } from './present';
import { dragReorder } from './reorder';
import { ShareDialog } from './share';

export type Mode = 'view' | 'edit' | 'present' | 'review';

interface Draft {
  /** Set when editing an existing comment or review mark. */
  id?: string;
  position: Vec3;
  normal?: Vec3;
  /** The camera at the tap: a review mark keeps it. */
  view?: CameraView;
}

const KIND_LABEL: Record<AnnotationKind, string> = { feature: 'Feature', spec: 'Spec', upgrade: 'Upgrade', note: 'Note' };
const BG_LABEL: Record<BackgroundMode, string> = { transparent: 'Clear', green: 'Green', studio: 'Studio', dark: 'Dark' };

export interface AppElements {
  topbar: HTMLElement;
  stage: HTMLElement;
  panel: HTMLElement;
}

export class App {
  mode: Mode = 'view';
  activeHotspot: string | null = null;
  activeAnnotation: string | null = null;
  presentStep = 0;
  /** Review marks of the open scene (`bike-review/1`): never part of the scene, its export or a share link. */
  marks: ReviewMark[] = [];
  private marksScene = '';
  activeMark: string | null = null;
  private draft: Draft | null = null;
  private draftPin: HTMLDivElement;
  private toastEl: HTMLDivElement;
  private present: PresentView;
  private shareDialog = new ShareDialog();
  /** The published scene this page was opened with (`?scene=`), for the share link. */
  published: Published | null = null;
  /** The site's published bikes (`scenes/index.json`), for the Bike picker. */
  bikes: PublishedBike[] = [];
  private pins: PinLayer;
  /** Dropped model files by filename, so scenes can reference them by name. */
  private modelFiles = new Map<string, string>();
  private loadedModelKey = '';
  /** The last capture bundle opened; its poses and image list feed the photo close-ups. */
  capture: CaptureBundle | null = null;
  private modelTools: ModelTools;
  /** What the last open() did on its own (auto-orient, crop suggestion), for the capture toast. */
  private openNote = '';
  /** Bundles kept in browser storage so capture scenes survive reloads (newest first). */
  storedCaptures: CachedCapture[] = [];
  private openMenu = false;
  private exportMenuEl: HTMLElement | null = null;
  /** Turntable length; E2E shortens it. */
  turntableSeconds = TURNTABLE_SECONDS;
  /** Photos of the open capture (`captureUrl`), and the matrix from pose space into model-root space. */
  private photos: PhotoLibrary | null = null;
  private captureUrl = '';
  private captureSpace: number[] | null = null;
  private rankCache = new Map<string, RankedPhoto[]>();
  private lightbox = new Lightbox();
  /** Settles once the Bike picker's list is in: the picker can change the top bar's height, and so the stage's. */
  readonly bikesLoaded: Promise<void>;

  constructor(
    private store: SceneStore,
    private viewer: Viewer,
    private els: AppElements,
    private baseUrl: string,
    /** Null when the browser offers no usable storage; captures then need re-dropping after a reload. */
    private cache: Promise<CaptureCache | null> = Promise.resolve(null),
    /** Where review marks are kept; null when the browser offers no local storage. */
    private storage: KeyValueStorage | null = null,
  ) {
    this.pins = new PinLayer(viewer, els.stage, (id) => void (this.mode === 'review' ? this.focusMark(id) : this.focusAnnotation(id)));
    this.modelTools = new ModelTools(store, viewer, (m, tone, ms) => this.toast(m, tone, ms));
    viewer.cropEditor.onCommit = (box) => this.modelTools.commitCrop(box);
    this.draftPin = h('div', { class: 'pin draft', hidden: true }, '+');
    this.toastEl = h('div', { class: 'toast', role: 'status', hidden: true });
    els.stage.append(this.draftPin, this.toastEl);
    this.present = new PresentView(viewer, els.stage, { go: (step) => this.goToStep(step), focus: (id) => void this.focusAnnotation(id) }, KIOSK_DEFAULTS);
    viewer.onFrame(() => this.positionDraftPin());

    store.subscribe(() => this.render());
    this.bindStage();
    this.bindKeys();
    void this.refreshStored();
    this.bikesLoaded = loadBikeIndex(location.href).then((bikes) => {
      this.bikes = bikes;
      if (bikes.length > 1) this.renderTopbar(this.store.scene);
    });
  }

  /** Opens a published scene (`?scene=`, the Bike picker). Local edits to it win unless `fresh`; customers get present/customer.ts instead. */
  async openPublished(param: string, fresh = false): Promise<void> {
    const { scene, href } = await loadPublishedScene(param, location.href);
    // Its relative model and photo URLs resolve against the scene; another folder's `model.glb` is another model.
    if (href !== this.baseUrl) this.loadedModelKey = '';
    this.baseUrl = href;
    this.published = { param, scene };
    await this.open(fresh ? scene : (this.store.saved(scene.id) ?? scene));
  }

  /** Loads the scene's model (if changed) and syncs everything to the store. */
  async open(scene: BikeScene, opts: { frame?: boolean } = {}): Promise<void> {
    // Marks, and a note being written, belong to one scene. The same scene again keeps them: they may exist only in memory.
    if (scene.id !== this.marksScene) {
      this.marksScene = scene.id;
      this.marks = loadMarks(this.storage, scene.id);
      this.activeMark = null;
      this.draft = null;
    }
    this.store.replace(scene);
    await this.syncModel(scene.model);
    this.openNote = '';
    const loaded = this.loadedModelKey === `${scene.model.format}:${scene.model.url}`;
    // Area-mode scans include the floor and the room: suggest a crop box (off until the user turns
    // it on) and only auto-orient once cropped, since the room would dominate the orientation.
    const area = this.capture?.manifest.mode === 'area' && bundleNameOf(scene.model.url) !== null;
    if (loaded && area && !this.store.scene.crop) {
      const box = this.modelTools.suggestCropBox();
      if (box) this.store.update({ crop: { ...box, enabled: false } });
      this.openNote = AREA_CROP_NOTE;
    }
    // A fresh capture can arrive lying at any angle: stand it up once, visibly and undoably.
    const orient = loaded && shouldAutoOrient(this.store.scene) && (!area || !!this.store.scene.crop?.enabled) && this.modelTools.autoOrient();
    if (orient) this.openNote = AUTO_ORIENT_NOTE;
    if (this.openNote) this.toast(this.openNote, 'info', 6000);
    if (opts.frame !== false || orient) this.viewer.setView(this.viewer.overviewView());
  }

  async syncModel(ref: ModelRef): Promise<void> {
    const key = `${ref.format}:${ref.url}`;
    if (key === this.loadedModelKey) {
      this.viewer.applyTransform(ref);
      return;
    }
    let url = this.resolveModelUrl(ref);
    // A capture scene after a reload: its bundle may be in browser storage.
    const restored = !url && bundleNameOf(ref.url) ? await this.loadFromCache(ref.url, this.store.scene.id) : null;
    if (restored) url = this.resolveModelUrl(ref);
    if (!url) {
      const bundle = bundleNameOf(ref.url);
      this.toast(bundle ? `Drop “${bundle}” onto the viewer to reopen this capture.` : `Model “${ref.url}” is not loaded. Drop the file onto the viewer to reopen it.`, 'error', 0);
      return;
    }
    this.toast('Loading model…', 'info', 0);
    try {
      const object = await loadModel(url, ref.format);
      this.viewer.setModel(centerOnGround(object), ref);
      this.lastTap = null;
      this.loadedModelKey = key;
      this.captureSpace = ref.url === this.captureUrl ? sourceToModelRoot(this.viewer.modelRoot) : null;
      this.rankCache.clear();
      this.render();
      this.modelWarnings = loadWarnings(object);
      if (this.modelWarnings.length) this.toast(this.modelWarnings.join(' '), 'error', 8000);
      else this.toast(restored ? `Reopened “${restored.manifest.name}” from this browser’s storage.` : '');
    } catch (err) {
      this.toast(err instanceof Error ? err.message : String(err), 'error', 0);
    }
  }

  /** Applies URL parameters (auto-advance timing). The customer link (`?view=present`) never builds an App: see present/BikePresenter. */
  configure(params: ViewParams): void {
    this.present.kiosk.configure({ interval: params.interval, idle: params.idle });
    this.render();
  }

  /** Auto-advance through the areas (kiosk); `?kiosk=1` or the ▶ button in Present mode. */
  startKiosk(): void {
    this.setMode('present');
    if (this.mode === 'present') this.present.kiosk.play();
  }

  /** Pending first tap of a possible double-tap; dropped on mode and model changes so it can't turn the next tap into a pivot. */
  private lastTap: { x: number; y: number; t: number } | null = null;

  setMode(mode: Mode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    this.lastTap = null;
    this.draft = null;
    document.body.dataset.mode = mode;
    if (mode === 'present') this.goToStep(0);
    else this.present.hide();
    if (mode === 'edit') this.toast('Edit mode: tap the bike to pin a comment.', 'info');
    if (mode === 'review') this.toast(REVIEW_MODE_TOAST, 'info');
    this.render();
  }

  render(): void {
    const scene = this.store.scene;
    // Undo can remove the focused area or the comment being edited (its Save would write nowhere); a changed one re-renders from the scene.
    if (this.activeHotspot && !scene.hotspots.some((x) => x.id === this.activeHotspot)) this.activeHotspot = null;
    const review = this.mode === 'review';
    if (this.draft?.id && !(review ? this.marks : scene.annotations).some((a) => a.id === this.draft!.id)) this.draft = null;
    this.viewer.applyTransform(scene.model);
    this.viewer.setBackground(scene.background);
    this.viewer.setCrop(scene.crop);
    this.viewer.cropEditor.setVisible(this.mode === 'edit' && scene.model.format !== 'demo');
    // Review mode shows the marks and nothing else; every other mode shows the sales comments and no mark.
    this.pins.setAnnotations(review ? markPins(this.marks) : scene.annotations);
    this.pins.filter(!review && this.activeHotspot ? this.store.annotationsFor(this.activeHotspot).map((a) => a.id) : null);
    this.pins.setActive(review ? this.activeMark : this.activeAnnotation);
    this.renderTopbar(scene);
    this.renderPanel(scene);
    if (this.mode === 'present') this.renderPresent(scene);
  }

  // ---------------------------------------------------------------- navigation

  async focusHotspot(id: string | null): Promise<void> {
    this.activeHotspot = id;
    this.activeAnnotation = null;
    this.render();
    const hotspot = this.store.scene.hotspots.find((x) => x.id === id);
    await this.viewer.flyTo(hotspot ? hotspot.view : this.viewer.overviewView());
  }

  /** Saves the camera as the area's view and makes the area the active one, so the click visibly did something. */
  private setAreaView(hs: Hotspot): void {
    this.activeHotspot = hs.id;
    this.activeAnnotation = null;
    this.store.updateHotspot(hs.id, { view: this.viewer.getView() });
    this.toast(`View saved for “${hs.name}”.`, 'info');
  }

  async focusAnnotation(id: string): Promise<void> {
    const a = this.store.scene.annotations.find((x) => x.id === id);
    if (!a) return;
    this.activeAnnotation = id;
    if (this.mode === 'present') {
      const step = this.presentSteps().findIndex((s) => s?.id === a.hotspotId);
      if (step >= 0) this.presentStep = step;
    } else if (a.hotspotId && this.activeHotspot && a.hotspotId !== this.activeHotspot) {
      this.activeHotspot = a.hotspotId;
    }
    this.render();
    this.panelCard(id)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    const hotspot = this.store.scene.hotspots.find((h) => h.id === a.hotspotId);
    const radius = hotspot ? distance(hotspot.view.position, hotspot.view.target) * 0.75 : 0.6;
    await this.viewer.flyTo(viewForPoint(a.position, a.normal, this.viewer.getView().position, Math.max(0.25, radius)));
  }

  private presentSteps(): (Hotspot | null)[] {
    return [null, ...this.store.scene.hotspots];
  }

  goToStep(step: number): void {
    const steps = this.presentSteps();
    this.presentStep = wrapStep(step, steps.length);
    this.present.kiosk.restart();
    const hotspot = steps[this.presentStep];
    void this.focusHotspot(hotspot ? hotspot.id : null);
  }

  // ---------------------------------------------------------------- top bar

  private renderTopbar(scene: BikeScene): void {
    const brand = h('div', { class: 'brand' }, h('strong', {}, scene.name), scene.price ? h('span', { class: 'price' }, scene.price) : null);
    const share = h('button', { type: 'button', class: 'share', title: 'Send this bike to a customer', onclick: () => void this.share() }, 'Share');
    const bg = h(
      'div',
      { class: 'segmented', role: 'group', 'aria-label': 'Background' },
      ...BACKGROUND_MODES.map((m) =>
        h('button', { type: 'button', class: m === scene.background ? 'on' : '', dataset: { bg: m }, onclick: () => this.store.update({ background: m }) }, BG_LABEL[m]),
      ),
    );
    const modes = h(
      'div',
      { class: 'segmented', role: 'group', 'aria-label': 'Mode' },
      ...(['view', 'edit', 'present', 'review'] as Mode[]).map((m) =>
        h('button', { type: 'button', class: m === this.mode ? 'on' : '', onclick: () => this.setMode(m) }, m[0].toUpperCase() + m.slice(1)),
      ),
    );
    const fileInput = h('input', {
      type: 'file',
      accept: '.zip,.glb,.gltf,.usdz,.ply,.json',
      hidden: true,
      onchange: (e: Event) => {
        const file = (e.target as HTMLInputElement).files?.[0];
        if (file) void this.openFile(file);
      },
    });
    const openTitle = 'Open an iPhone capture (.bikecapture.zip), a model (GLB, USDZ, PLY) or a scene JSON';
    const menu = h(
      'div',
      { class: 'actions' },
      h(
        'div',
        { class: 'open-menu' },
        h(
          'button',
          {
            type: 'button',
            title: openTitle,
            'aria-haspopup': this.storedCaptures.length ? 'menu' : undefined,
            'aria-expanded': this.storedCaptures.length ? String(this.openMenu) : undefined,
            // With nothing stored, Open goes straight to the file picker.
            onclick: () => (this.storedCaptures.length ? this.toggleOpenMenu() : fileInput.click()),
          },
          'Open…',
        ),
        this.openMenu && this.storedCaptures.length ? this.storedMenu(fileInput) : null,
      ),
      h('button', { type: 'button', onclick: () => download(`${slugify(scene.name)}.bike.json`, this.store.toJSON()) }, 'Export'),
      this.exportMenu(),
      h('button', { type: 'button', onclick: () => void this.focusHotspot(null) }, 'Reset view'),
      share,
      fileInput,
    );
    this.els.topbar.replaceChildren(
      brand,
      ...(this.bikes.length > 1 && this.mode !== 'present' ? [this.bikePicker(scene)] : []),
      modes,
      bg,
      menu,
    );
  }

  /** Switches between the published bikes; a local scene shows as an extra, unselectable entry. */
  private bikePicker(scene: BikeScene): HTMLElement {
    const current = currentBike(this.bikes, this.published, scene, location.href);
    const select = h(
      'select',
      {
        onchange: () => {
          const bike = this.bikes.find((b) => b.id === select.value);
          if (bike) void this.pickBike(bike, select);
        },
      },
      current ? null : h('option', { value: '', selected: true, disabled: true }, scene.name),
      ...this.bikes.map((b) => h('option', { value: b.id, selected: b === current }, b.name)),
    );
    return h('label', { class: 'bike-picker', title: 'Show another published bike' }, h('span', {}, 'Bike'), select);
  }

  private async pickBike(bike: PublishedBike, select: HTMLSelectElement): Promise<void> {
    select.disabled = true;
    try {
      await this.openPublished(bike.scene, readViewParams(location.search).fresh);
      // Replace, not push: Back would change the URL without reopening the bike.
      history.replaceState(history.state, '', withSceneParam(location.href, bike.scene));
    } catch (err) {
      this.toast(err instanceof Error ? err.message : String(err), 'error', 8000);
    }
    // The top bar re-rendered (or must, to show the bike still open): keep keyboard focus on the picker.
    this.renderTopbar(this.store.scene);
    this.els.topbar.querySelector<HTMLSelectElement>('.bike-picker select')?.focus();
  }

  /** Snapshot / turntable menu, built once so its choices survive top-bar re-renders. */
  private exportMenu(): HTMLElement {
    if (this.exportMenuEl) return this.exportMenuEl;
    const supported = typeof MediaRecorder !== 'undefined' && 'captureStream' in HTMLCanvasElement.prototype;
    const mime = videoMimeType(supported ? (t) => MediaRecorder.isTypeSupported(t) : null);
    const scale = h('select', {}, ...SNAPSHOT_SCALES.map((s) => h('option', { value: String(s), selected: s === DEFAULT_SNAPSHOT_SCALE }, `${s}× stage`)));
    const background = h('select', {}, ...EXPORT_BACKGROUNDS.map((b) => h('option', { value: b }, EXPORT_BACKGROUND_LABEL[b])));
    const withPins = h('input', { type: 'checkbox' });
    const overlay = () => (withPins.checked ? (ctx: CanvasRenderingContext2D, s: number) => this.pins.drawInto(ctx, s) : undefined);
    const backdrop = (video = false) => exportBackdrop(background.value as ExportBackground, this.store.scene.background, video);
    const fail = (err: unknown) => this.toast(`Export failed: ${err instanceof Error ? err.message : String(err)}`, 'error', 8000);
    const savePng = async () => {
      const { width, height } = this.viewer.viewport;
      const size = snapshotSize(width, height, Number(scale.value), this.viewer.maxSnapshotSide());
      const bd = backdrop();
      try {
        download(snapshotFileName(this.store.scene.name, bd, size), await this.viewer.snapshot(size, bd, overlay()));
      } catch (err) {
        fail(err);
      }
    };
    const recordLabel = mime ? `Record 360° ${videoExtension(mime) === 'mp4' ? 'MP4' : 'WebM'}` : '';
    const record = h('button', { type: 'button', onclick: () => void recordTurntable() }, recordLabel);
    const recordTurntable = async () => {
      if (!mime || record.disabled) return;
      record.disabled = true;
      const { width, height } = this.viewer.viewport;
      try {
        const blob = await this.viewer.recordTurntable({
          mimeType: mime,
          size: videoSize(width, height, this.viewer.renderer.getPixelRatio()),
          seconds: this.turntableSeconds,
          backdrop: backdrop(true),
          overlay: overlay(),
          onProgress: (t) => (record.textContent = `Recording… ${Math.round(t * 100)}%`),
        });
        download(turntableFileName(this.store.scene.name, mime), blob);
      } catch (err) {
        fail(err);
      } finally {
        record.disabled = false;
        record.textContent = recordLabel;
      }
    };
    const menu = h(
      'div',
      { class: 'menu export-form', hidden: true },
      h('label', {}, 'Size', scale),
      h('label', {}, 'Background', background),
      h('label', {}, 'Show pins', withPins),
      h('button', { type: 'button', class: 'primary', onclick: () => void savePng() }, 'Save PNG'),
      // Hidden where the browser cannot record a canvas (no MediaRecorder, or no WebM/MP4 encoder).
      mime ? record : null,
      mime ? h('p', { class: 'hint' }, `One turn around the bike, ${this.turntableSeconds} s. Videos have no transparency: Transparent records on the studio backdrop.`) : null,
    );
    const toggle = h('button', { type: 'button', title: 'Save a high-res PNG or a 360° turntable video', 'aria-haspopup': 'true', 'aria-expanded': 'false' }, 'Snapshot');
    const show = (open: boolean) => {
      menu.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
    };
    toggle.addEventListener('click', () => show(!!menu.hidden));
    window.addEventListener('pointerdown', (e) => !menu.hidden && !(e.target as HTMLElement)?.closest?.('.export-menu') && show(false));
    window.addEventListener('keydown', (e) => e.key === 'Escape' && show(false));
    return (this.exportMenuEl = h('div', { class: 'export-menu' }, toggle, menu));
  }

  private toggleOpenMenu(open = !this.openMenu): void {
    if (this.openMenu === open) return;
    this.openMenu = open;
    this.render();
  }

  private storedMenu(fileInput: HTMLInputElement): HTMLElement {
    const current = this.store.scene.model.url;
    return h(
      'div',
      { class: 'menu', role: 'menu' },
      h('button', { type: 'button', role: 'menuitem', class: 'menu-file', onclick: () => (this.toggleOpenMenu(false), fileInput.click()) }, 'Choose a file…'),
      h('h3', {}, 'Stored captures'),
      h(
        'ul',
        { class: 'stored' },
        ...this.storedCaptures.map((e) =>
          h(
            'li',
            { class: e.url === current ? 'on' : '' },
            h(
              'button',
              { type: 'button', role: 'menuitem', class: 'stored-open', title: e.bundleName, onclick: () => void this.openStored(e) },
              h('span', {}, e.name),
              h('small', {}, formatBytes(e.bytes)),
            ),
            h('button', { type: 'button', class: 'danger', 'aria-label': `Forget ${e.name}`, title: 'Remove from this browser', onclick: () => void this.forgetStored(e) }, '×'),
          ),
        ),
      ),
      h('p', { class: 'hint' }, 'Kept in this browser only, so captures reopen after a reload.'),
    );
  }

  // ---------------------------------------------------------------- side panel

  private renderPanel(scene: BikeScene): void {
    if (this.mode === 'review') return this.els.panel.replaceChildren(this.reviewPanel());
    const editing = this.mode === 'edit';
    const sections: HTMLElement[] = [];

    if (editing) sections.push(this.historyButtons(), this.detailsEditor(scene), this.specsEditor(scene));
    if (editing && scene.model.format !== 'demo') sections.push(this.modelTools.render(scene));

    const areas = h(
      'ul',
      { class: 'areas' },
      h('li', {}, h('button', { type: 'button', class: this.activeHotspot === null ? 'on' : '', onclick: () => void this.focusHotspot(null) }, 'Whole bike', h('small', {}, String(scene.annotations.length)))),
      ...scene.hotspots.map((hs) =>
        h(
          'li',
          {},
          h(
            'button',
            { type: 'button', class: this.activeHotspot === hs.id ? 'on' : '', onclick: () => void this.focusHotspot(hs.id) },
            hs.name,
            h('small', {}, String(this.store.annotationsFor(hs.id).length)),
          ),
          editing
            ? h(
                'span',
                { class: 'row-actions' },
                h('button', { type: 'button', title: 'Save the current camera as this area’s view', onclick: () => this.setAreaView(hs) }, 'Set view'),
                h('button', { type: 'button', title: 'Rename', onclick: () => this.renameHotspot(hs) }, 'Rename'),
                h('button', { type: 'button', class: 'danger', title: 'Delete area', onclick: () => this.deleteHotspot(hs) }, '×'),
              )
            : null,
        ),
      ),
    );
    sections.push(
      h(
        'section',
        {},
        h('h2', {}, 'Areas'),
        areas,
        editing ? h('p', { class: 'hint' }, DEPTH_HINT) : null,
        editing ? h('button', { type: 'button', class: 'add', onclick: () => this.addHotspotFromView() }, '+ Save current view as area') : null,
      ),
    );

    const activeArea = scene.hotspots.find((x) => x.id === this.activeHotspot);
    const areaPhotos = activeArea ? this.photoStrip(activeArea.name, this.areaTarget(activeArea), activeArea) : null;
    if (areaPhotos) sections.push(h('section', { class: 'photos' }, h('h2', {}, `${activeArea!.name} photos`), areaPhotos));

    if (this.draft) sections.push(this.commentEditor(scene, this.draft));

    const list = this.activeHotspot ? this.store.annotationsFor(this.activeHotspot) : scene.annotations;
    const numberOf = new Map(scene.annotations.map((a, i) => [a.id, i + 1]));
    sections.push(
      h(
        'section',
        {},
        h('h2', {}, 'Comments'),
        list.length === 0
          ? h('p', { class: 'empty' }, editing ? 'Tap the bike to pin a comment here.' : 'No comments for this area yet.')
          : this.commentList(list, numberOf, editing),
      ),
    );
    // Saving a field re-renders the panel: put focus back on the same field (Tab from a spec name to its value).
    const focusKey = (document.activeElement as HTMLElement | null)?.dataset?.focus;
    this.els.panel.replaceChildren(...sections);
    if (focusKey) this.els.panel.querySelector<HTMLElement>(`[data-focus="${focusKey}"]`)?.focus();
  }

  private historyButtons(): HTMLElement {
    const button = (dir: 'undo' | 'redo', label: string, title: string, enabled: boolean) =>
      h('button', { type: 'button', title, disabled: !enabled, onclick: () => this.history(dir) }, label);
    return h(
      'div',
      { class: 'row history' },
      button('undo', '↶ Undo', 'Undo (Ctrl/Cmd+Z)', this.store.canUndo),
      button('redo', '↷ Redo', 'Redo (Shift+Ctrl/Cmd+Z)', this.store.canRedo),
    );
  }

  private history(dir: 'undo' | 'redo'): void {
    const model = this.store.scene.model;
    if (!this.store[dir]()) return;
    // Model changes move the whole bike: frame it again.
    if (this.store.scene.model !== model) void this.viewer.flyTo(this.viewer.overviewView(), 600);
  }

  private detailsEditor(scene: BikeScene): HTMLElement {
    const field = (label: string, value: string, onChange: (v: string) => void) =>
      h('label', {}, label, h('input', { value, onchange: (e: Event) => onChange((e.target as HTMLInputElement).value.trim()) }));
    return h(
      'section',
      { class: 'details' },
      h('h2', {}, 'Bike'),
      field('Name', scene.name, (v) => this.store.update({ name: v || 'Untitled bike' })),
      field('Brand', scene.brand ?? '', (v) => this.store.update({ brand: v || undefined })),
      field('Model', scene.modelName ?? '', (v) => this.store.update({ modelName: v || undefined })),
      field('Price', scene.price ?? '', (v) => this.store.update({ price: v || undefined })),
    );
  }

  /** Spec sheet rows: saved from the inputs on every change, so an added row exists only once it has text. */
  private specsEditor(scene: BikeScene): HTMLElement {
    const list = h('div', { class: 'spec-rows' });
    const save = () => {
      const rows = [...list.querySelectorAll<HTMLElement>('.spec-row')].map((r) => ({ label: r.querySelector<HTMLInputElement>('[name=label]')!.value, value: r.querySelector<HTMLTextAreaElement>('[name=value]')!.value }));
      const specs = cleanSpecs(rows);
      this.store.update({ specs: specs.length ? specs : undefined });
    };
    // `change` fires before Tab moves focus: save once it has landed, so the re-render can put it back.
    const saveSoon = () => setTimeout(save);
    // Grows with its text; CSS max-height caps it at 4 lines and scrolls beyond.
    const grow = (t: HTMLTextAreaElement) => ((t.style.height = 'auto'), (t.style.height = `${t.scrollHeight}px`));
    const row = (r: SpecRow, i: number) => {
      const el: HTMLElement = h(
        'div',
        { class: 'spec-row' },
        h('input', { name: 'label', dataset: { focus: `spec-${i}-label` }, value: r.label, placeholder: 'Spec', 'aria-label': 'Spec name', onchange: saveSoon }),
        h('textarea', { name: 'value', rows: 1, dataset: { focus: `spec-${i}-value` }, placeholder: 'Value', 'aria-label': `${r.label || 'Spec'} value`, onchange: saveSoon, oninput: (e: Event) => grow(e.target as HTMLTextAreaElement) }),
        h('button', { type: 'button', class: 'danger', title: 'Remove row', 'aria-label': `Remove ${r.label || 'row'}`, onclick: () => (el.remove(), save()) }, '×'),
      );
      const value = el.querySelector<HTMLTextAreaElement>('[name=value]')!;
      value.value = r.value;
      requestAnimationFrame(() => grow(value)); // scrollHeight is 0 before layout
      return el;
    };
    list.append(...specsForEdit(scene.specs).map(row));
    return h(
      'section',
      { class: 'spec-sheet' },
      h('h2', {}, 'Spec sheet'),
      list,
      h('button', { type: 'button', class: 'add', onclick: () => list.append(row({ label: '', value: '' }, list.children.length)) }, '+ Add spec'),
      h('p', { class: 'hint' }, 'Shown on the first Present card. Rows without a value stay hidden.'),
    );
  }

  private commentList(list: Annotation[], numberOf: Map<string, number>, editing: boolean): HTMLElement {
    const ol = h('ol', { class: 'comments' }, ...list.map((a, i) => this.commentCard(a, numberOf.get(a.id) ?? 0, editing, i, list)));
    // Order is what customers see in Present mode (and the pin numbers); moves stay within the shown area.
    if (editing) dragReorder(ol, '.drag', (id, to) => this.store.moveAnnotation(id, to, list.map((x) => x.id)));
    return ol;
  }

  private commentCard(a: Annotation, n: number, editing: boolean, index = 0, list: Annotation[] = []): HTMLElement {
    const area = this.store.scene.hotspots.find((x) => x.id === a.hotspotId);
    return h(
      'li',
      { class: `comment${a.id === this.activeAnnotation ? ' on' : ''}`, dataset: { id: a.id, kind: a.kind }, onclick: () => void this.focusAnnotation(a.id) },
      editing ? h('span', { class: 'drag', title: 'Drag to reorder', 'aria-hidden': 'true' }, '⋮⋮') : null,
      h('span', { class: 'num' }, String(n)),
      h(
        'div',
        { class: 'body' },
        h('div', { class: 'meta' }, h('span', { class: 'kind' }, KIND_LABEL[a.kind]), area && !this.activeHotspot ? h('span', { class: 'area' }, area.name) : null, a.price ? h('span', { class: 'price' }, a.price) : null),
        h('strong', {}, a.title || 'Untitled'),
        a.body ? markdownBlock(a.body) : null,
        a.id === this.activeAnnotation ? this.photoStrip(a.title || 'Comment', { point: a.position, side: a.normal }) : null,
        editing
          ? h(
              'span',
              { class: 'row-actions' },
              h('button', { type: 'button', onclick: (e: Event) => (e.stopPropagation(), this.editComment(a)) }, 'Edit'),
              h('button', { type: 'button', class: 'move', 'aria-label': `Move “${a.title}” up`, disabled: index === 0, onclick: (e: Event) => (e.stopPropagation(), this.moveComment(a, index - 1, list)) }, '↑'),
              h('button', { type: 'button', class: 'move', 'aria-label': `Move “${a.title}” down`, disabled: index === list.length - 1, onclick: (e: Event) => (e.stopPropagation(), this.moveComment(a, index + 1, list)) }, '↓'),
              h('button', { type: 'button', class: 'danger', onclick: (e: Event) => (e.stopPropagation(), this.deleteComment(a)) }, 'Delete'),
            )
          : null,
      ),
    );
  }

  private commentEditor(scene: BikeScene, draft: Draft): HTMLElement {
    const existing = draft.id ? scene.annotations.find((a) => a.id === draft.id) : undefined;
    const title = h('input', { name: 'title', required: true, placeholder: 'e.g. Full carbon fork', value: existing?.title ?? '' });
    const body = h('textarea', { name: 'body', rows: 3, placeholder: 'What should the customer know?' });
    body.value = existing?.body ?? '';
    const kind = h('select', { name: 'kind' }, ...ANNOTATION_KINDS.map((k) => h('option', { value: k, selected: (existing?.kind ?? 'feature') === k }, KIND_LABEL[k])));
    const price = h('input', { name: 'price', placeholder: '+$350 / included', value: existing?.price ?? '' });
    const defaultArea = existing ? existing.hotspotId : (this.activeHotspot ?? nearestHotspot(scene.hotspots, draft.position)?.id);
    const area = h(
      'select',
      { name: 'area' },
      h('option', { value: '' }, '— none —'),
      ...scene.hotspots.map((hs) => h('option', { value: hs.id, selected: hs.id === defaultArea }, hs.name)),
    );
    const form = h(
      'form',
      {
        class: 'editor',
        onsubmit: (e: Event) => {
          e.preventDefault();
          const data = {
            title: title.value.trim(),
            body: body.value.trim(),
            kind: kind.value as AnnotationKind,
            price: price.value.trim() || undefined,
            hotspotId: area.value || undefined,
          };
          let id = draft.id;
          if (id) this.store.updateAnnotation(id, data);
          else id = this.store.addAnnotation({ ...data, position: draft.position, normal: draft.normal }).id;
          this.draft = null;
          this.activeAnnotation = id;
          this.render();
        },
      },
      h('h2', {}, existing ? 'Edit comment' : 'New comment'),
      h('label', {}, 'Title', title),
      h('label', {}, 'Details', body),
      h('div', { class: 'row' }, h('label', {}, 'Type', kind), h('label', {}, 'Price', price)),
      h('label', {}, 'Area', area),
      h(
        'div',
        { class: 'row' },
        h('button', { type: 'submit', class: 'primary' }, 'Save'),
        h(
          'button',
          {
            type: 'button',
            onclick: () => {
              this.draft = null;
              this.render();
            },
          },
          'Cancel',
        ),
      ),
    );
    queueMicrotask(() => title.focus());
    return form;
  }

  private renderPresent(scene: BikeScene): void {
    const steps = this.presentSteps();
    const hotspot = steps[this.presentStep];
    this.present.render({
      scene,
      steps,
      step: this.presentStep,
      notes: hotspot ? this.store.annotationsFor(hotspot.id) : [],
      active: this.activeAnnotation,
      lede: presentLede(scene),
      photos: hotspot ? this.photoStrip(hotspot.name, this.areaTarget(hotspot), hotspot) : null,
    });
  }

  // ---------------------------------------------------------------- sharing

  private async share(): Promise<void> {
    const scene = this.store.scene;
    await this.shareDialog.share({
      option: shareOption(scene, this.published, location.href),
      sceneName: scene.name,
      packageInput: () => this.sharePackageInput(),
      toast: (m, tone, ms) => this.toast(m, tone, ms),
    });
  }

  /** The model bytes and the best close-ups of each area, for a `.bikeshare.zip`. */
  private async sharePackageInput(): Promise<SharePackageInput> {
    const scene = this.store.scene;
    const fetchBytes = async (url: string) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`could not read ${url} (${res.status})`);
      return new Uint8Array(await res.arrayBuffer());
    };
    let model: SharePackageInput['model'];
    if (scene.model.format !== 'demo') {
      const url = this.resolveModelUrl(scene.model);
      if (!url) throw new Error('the model is not loaded. Open the capture (or model file) first.');
      model = { bytes: await fetchBytes(url), format: scene.model.format };
    }
    const photos = new Map<string, Uint8Array[]>();
    for (const hs of scene.hotspots) {
      const jpegs: Uint8Array[] = [];
      for (const url of await this.areaPhotoUrls(hs)) {
        const bytes = await fetchBytes(url).catch(() => null);
        if (bytes && bytes[0] === 0xff && bytes[1] === 0xd8) jpegs.push(bytes);
      }
      if (jpegs.length) photos.set(hs.id, jpegs);
    }
    return { scene, model, photos };
  }

  /** Up to three JPEG URLs of an area's best close-ups: from the open capture, or a published scene's own. */
  private async areaPhotoUrls(hs: Hotspot): Promise<string[]> {
    const capture = this.capture;
    const lib = this.photos;
    if (capture?.poses && lib && this.captureSpace && this.store.scene.model.url === this.captureUrl) {
      const ranked = rankPhotos(capture.poses.samples, capture.images, this.areaTarget(hs), { toModel: this.captureSpace, limit: 3 });
      const urls = await Promise.all(ranked.map((p) => lib.get(p.path, 'full')));
      return urls.filter((u): u is string => !!u);
    }
    return this.publishedPhotos(hs).slice(0, 3);
  }

  /** A published scene's own close-ups (`Hotspot.photos`), resolved against the scene URL. */
  private publishedPhotos(hs: Hotspot): string[] {
    return publishedPhotoUrls(hs.photos, this.baseUrl, location.href);
  }

  // ---------------------------------------------------------------- photo close-ups

  /** An area's target, seen from the side its saved camera view looks from. */
  private areaTarget(hs: Hotspot): RankTarget {
    const { position: p, target: t } = hs.view;
    return { point: t, side: [p[0] - t[0], p[1] - t[1], p[2] - t[2]] };
  }

  /** Capture photos that best show a point, as a filmstrip; null when there is nothing to show. */
  private photoStrip(label: string, target: RankTarget, area?: Hotspot): HTMLElement | null {
    const capture = this.capture;
    const lib = this.photos;
    if (!capture?.poses || !lib || !this.captureSpace || this.store.scene.model.url !== this.captureUrl) {
      const items = (area ? this.publishedPhotos(area) : []).map((path) => ({ path }));
      if (!items.length) return null;
      return filmstrip(items, URL_PHOTOS, (i) => this.lightbox.open(items, i, URL_PHOTOS, label), label);
    }
    const key = JSON.stringify(target);
    let ranked = this.rankCache.get(key);
    if (!ranked) {
      ranked = rankPhotos(capture.poses.samples, capture.images, target, { toModel: this.captureSpace, limit: 8 });
      this.rankCache.set(key, ranked);
    }
    if (!ranked.length) return null;
    const photos = ranked;
    const strip = filmstrip(photos, lib, (i) => this.lightbox.open(photos, i, lib, label), label);
    if (lib.hasZip) return strip;
    const bundle = bundleNameOf(this.captureUrl);
    return h('div', { class: 'photo-block' }, strip, h('p', { class: 'hint' }, `Photos kept in this browser. Drop “${bundle}” to load any others.`));
  }

  /** Points the photo close-ups at a capture; the zip (if any) is read lazily, photo by photo. */
  private setCapture(bundle: CaptureBundle, url: string, zip: Blob | null, stored: Promise<unknown>): void {
    this.photos?.dispose();
    this.capture = bundle;
    this.captureUrl = url;
    this.captureSpace = null;
    this.rankCache.clear();
    this.photos = new PhotoLibrary({ url, zip, root: bundle.root, cache: this.cache, stored });
  }

  // ---------------------------------------------------------------- editing actions

  private addHotspotFromView(): void {
    const name = prompt('Name this area (e.g. Fork, Drivetrain):')?.trim();
    if (!name) return;
    const hs = this.store.addHotspot({ name, view: this.viewer.getView() });
    this.activeHotspot = hs.id;
    this.render();
  }

  private renameHotspot(hs: Hotspot): void {
    const name = prompt('Rename area:', hs.name)?.trim();
    if (name) this.store.updateHotspot(hs.id, { name });
  }

  private deleteHotspot(hs: Hotspot): void {
    if (!confirm(`Delete area “${hs.name}”? Its comments are kept.`)) return;
    if (this.activeHotspot === hs.id) this.activeHotspot = null;
    this.store.removeHotspot(hs.id);
  }

  private editComment(a: Annotation): void {
    this.draft = { id: a.id, position: a.position, normal: a.normal };
    this.render();
  }

  private moveComment(a: Annotation, to: number, list: Annotation[]): void {
    this.store.moveAnnotation(a.id, to, list.map((x) => x.id));
    // Keep keyboard focus on the moved comment so repeated presses keep moving it.
    queueMicrotask(() => this.panelCard(a.id)?.querySelector<HTMLButtonElement>('.move:not(:disabled)')?.focus());
  }

  private deleteComment(a: Annotation): void {
    if (!confirm(`Delete comment “${a.title}”?`)) return;
    if (this.activeAnnotation === a.id) this.activeAnnotation = null;
    this.store.removeAnnotation(a.id);
  }

  // ---------------------------------------------------------------- review marks

  /** The panel in Review mode: the marks on this model, the editor of the one being written, and the two exports. */
  private reviewPanel(): HTMLElement {
    const none = !this.marks.length;
    const cards = this.marks.map((m, i) =>
      h(
        'li',
        { class: `comment${m.id === this.activeMark ? ' on' : ''}`, dataset: { id: m.id }, onclick: () => void this.focusMark(m.id) },
        h('span', { class: 'num' }, String(i + 1)),
        h(
          'div',
          { class: 'body' },
          h('p', {}, m.text),
          h(
            'span',
            { class: 'row-actions' },
            h('button', { type: 'button', onclick: (e: Event) => (e.stopPropagation(), this.editMark(m)) }, 'Edit'),
            h('button', { type: 'button', class: 'danger', onclick: (e: Event) => (e.stopPropagation(), this.deleteMark(m)) }, 'Delete'),
          ),
        ),
      ),
    );
    return h(
      'section',
      { class: 'review' },
      h('h2', {}, 'Review marks'),
      // The editor takes the hint's place, so on a phone it fits the bottom sheet without scrolling.
      this.draft ? this.markEditor(this.draft) : h('p', { class: 'hint' }, REVIEW_HINT),
      none ? h('p', { class: 'empty' }, 'No marks on this model yet.') : h('ol', { class: 'comments' }, ...cards),
      h(
        'div',
        { class: 'row' },
        h('button', { type: 'button', class: 'primary', disabled: none, onclick: () => void this.copyReview() }, 'Copy JSON'),
        h('button', { type: 'button', disabled: none, onclick: () => download(reviewFileName(this.store.scene.name), JSON.stringify(this.review(), null, 2)) }, 'Download'),
      ),
      h('p', { class: 'hint' }, REVIEW_LOAD_HINT),
    );
  }

  private markEditor(draft: Draft): HTMLElement {
    const existing = this.marks.find((m) => m.id === draft.id);
    const text = h('textarea', { name: 'text', rows: 2, required: true, placeholder: 'e.g. Thin ribbons stick out next to the rotor' });
    text.value = existing?.text ?? '';
    const form = h(
      'form',
      {
        class: 'editor',
        onsubmit: (e: Event) => {
          e.preventDefault();
          const value = text.value.trim();
          if (!value) return text.focus();
          const mark = existing ? { ...existing, text: value } : newMark(draft, draft.view ?? this.viewer.getView(), value);
          this.draft = null;
          this.activeMark = mark.id;
          this.setMarks(mergeMarks(this.marks, [mark]));
          this.panelCard(mark.id)?.scrollIntoView({ block: 'nearest' });
        },
      },
      h('label', {}, 'What is wrong here?', text),
      h(
        'div',
        { class: 'row' },
        h('button', { type: 'submit', class: 'primary' }, 'Save'),
        h(
          'button',
          {
            type: 'button',
            onclick: () => {
              this.draft = null;
              this.render();
            },
          },
          'Cancel',
        ),
      ),
    );
    queueMicrotask(() => text.focus());
    return form;
  }

  /** Selects a mark and flies to the view the owner had when marking it. */
  async focusMark(id: string): Promise<void> {
    const mark = this.marks.find((m) => m.id === id);
    if (!mark) return;
    this.activeMark = id;
    this.render();
    this.panelCard(id)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    await this.viewer.flyTo(mark.view);
  }

  private editMark(m: ReviewMark): void {
    this.draft = { id: m.id, position: m.position, normal: m.normal };
    this.render();
  }

  private deleteMark(m: ReviewMark): void {
    if (!confirm('Delete this mark?')) return;
    if (this.activeMark === m.id) this.activeMark = null;
    this.setMarks(this.marks.filter((x) => x.id !== m.id));
  }

  private review(): BikeReview {
    return reviewOf(this.store.scene, this.marks, { triangles: this.viewer.modelTriangles, page: location.href });
  }

  private setMarks(marks: ReviewMark[]): void {
    this.marks = marks;
    if (!saveReview(this.storage, this.review())) this.toast(REVIEW_NOT_SAVED, 'error', 8000);
    this.render();
  }

  private async copyReview(): Promise<void> {
    try {
      await navigator.clipboard.writeText(JSON.stringify(this.review()));
      this.toast(reviewCopiedMessage(this.marks.length), 'info');
    } catch {
      this.toast(REVIEW_COPY_BLOCKED, 'error', 6000);
    }
  }

  /** A dropped or picked `bike-review/1` file: its marks join the ones here and Review mode shows them. */
  private openReview(json: unknown): void {
    try {
      const review = parseReview(json);
      this.setMode('review');
      this.setMarks(mergeMarks(this.marks, review.marks));
      this.toast(reviewLoadedMessage(review, this.store.scene.id), 'info', 6000);
    } catch (err) {
      this.toast(`Not a review file: ${err instanceof Error ? err.message : String(err)}`, 'error', 0);
    }
  }

  // ---------------------------------------------------------------- input

  private bindStage(): void {
    const canvas = this.viewer.renderer.domElement;
    let down: { x: number; y: number; t: number } | null = null;
    canvas.addEventListener('pointerdown', (e) => (down = { x: e.clientX, y: e.clientY, t: performance.now() }));
    canvas.addEventListener('pointerup', (e) => {
      if (!down) return;
      const isTap = Math.hypot(e.clientX - down.x, e.clientY - down.y) < 6 && performance.now() - down.t < 500;
      down = null;
      if (!isTap || this.mode === 'present') return;
      const tap = { x: e.clientX, y: e.clientY, t: performance.now() };
      // One detector for mouse and touch (dblclick is unreliable on touch): the second tap pivots instead of pinning.
      if (this.lastTap && isDoubleTap(this.lastTap, tap)) {
        this.lastTap = null;
        this.draft = null; // the first tap of the pair opened a draft
        this.viewer.pivotAt(tap.x, tap.y);
        this.render();
        return;
      }
      this.lastTap = tap;
      if (this.mode !== 'edit' && this.mode !== 'review') return;
      const hit = this.viewer.pick(e.clientX, e.clientY);
      if (!hit) return;
      this.draft = { position: hit.position, normal: hit.normal, view: this.viewer.getView() };
      this.render();
    });

    const stage = this.els.stage;
    stage.addEventListener('dragover', (e) => {
      e.preventDefault();
      stage.classList.add('dropping');
    });
    stage.addEventListener('dragleave', () => stage.classList.remove('dropping'));
    stage.addEventListener('drop', (e) => {
      e.preventDefault();
      stage.classList.remove('dropping');
      const file = e.dataTransfer?.files?.[0];
      if (file) void this.openFile(file);
    });
  }

  private bindKeys(): void {
    window.addEventListener('pointerdown', (e) => {
      if (this.openMenu && !(e.target as HTMLElement)?.closest?.('.open-menu')) this.toggleOpenMenu(false);
    });
    window.addEventListener('keydown', (e) => {
      if (this.lightbox.handleKey(e)) return e.preventDefault();
      if (this.shareDialog.isOpen) return;
      if (e.key === 'Escape' && this.openMenu) return this.toggleOpenMenu(false);
      if ((e.target as HTMLElement)?.closest?.('input, textarea, select')) return;
      const key = e.key.toLowerCase();
      if (this.mode === 'edit' && (e.ctrlKey || e.metaKey) && (key === 'z' || key === 'y')) {
        e.preventDefault();
        return this.history(key === 'y' || e.shiftKey ? 'redo' : 'undo');
      }
      if (this.mode === 'present') {
        if (e.key !== 'k') this.present.kiosk.interact();
        if (e.key === 'ArrowRight' || e.key === ' ') this.goToStep(this.presentStep + 1);
        else if (e.key === 'ArrowLeft') this.goToStep(this.presentStep - 1);
        else if (e.key === 'Escape') this.setMode('view');
        else if (e.key === 'k') this.present.kiosk.toggle();
      } else if (e.key === 'Escape' && this.draft) {
        this.draft = null;
        this.render();
      }
    });
  }

  async openFile(file: File): Promise<void> {
    if (file.name.toLowerCase().endsWith('.zip')) {
      await this.openCapture(file);
      return;
    }
    if (file.name.toLowerCase().endsWith('.json')) {
      try {
        const json: unknown = JSON.parse(await file.text());
        if (isReviewJson(json)) return this.openReview(json);
        const scene = parseScene(json);
        await this.open(scene);
        this.toast(`Opened “${scene.name}”.`, 'info');
      } catch (err) {
        this.toast(`Not a bike scene: ${err instanceof Error ? err.message : String(err)}`, 'error', 0);
      }
      return;
    }
    const format = formatFromFilename(file.name);
    if (!format) {
      this.toast('Unsupported file. Use a .bikecapture.zip, .glb, .gltf, .usdz, .ply or a .bike.json scene.', 'error');
      return;
    }
    const previous = this.modelFiles.get(file.name);
    if (previous) URL.revokeObjectURL(previous);
    this.modelFiles.set(file.name, URL.createObjectURL(file));
    this.loadedModelKey = '';
    const current = this.store.scene;
    // Re-dropping the file a saved scene references restores that scene; anything else starts a new bike.
    if (current.model.url === file.name) await this.open(current, { frame: false });
    else await this.open(emptyScene({ url: file.name, format }, file.name.replace(/\.[^.]+$/, '')));
  }

  /** Opens an iOS `*.bikecapture.zip`: the model is unzipped in memory, never uploaded. */
  private async openCapture(file: File): Promise<void> {
    this.toast(`Reading “${file.name}”…`, 'info', 0);
    let bundle: CaptureBundle;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!looksLikeZip(bytes)) throw new Error('the file is not a zip.');
      bundle = await readCaptureBundle(bytes);
    } catch (err) {
      this.toast(`Could not open capture: ${err instanceof Error ? err.message : String(err)}`, 'error', 0);
      return;
    }
    const ref = captureModelRef(bundle, file.name);
    const previous = this.modelFiles.get(ref.url);
    if (previous) URL.revokeObjectURL(previous);
    this.modelFiles.set(ref.url, URL.createObjectURL(new Blob([bundle.model.data as BlobPart])));
    this.loadedModelKey = '';
    let markStored = () => {};
    this.setCapture(bundle, ref.url, file, new Promise<void>((resolve) => (markStored = resolve)));

    // Re-dropping a bundle brings back the comments saved for it; keep any model transform.
    const fresh = sceneFromCapture(bundle, file.name);
    const current = this.store.scene;
    const saved = current.id === fresh.id ? current : this.store.saved(fresh.id);
    const scene = saved ? { ...saved, model: { ...saved.model, ...ref } } : fresh;
    await this.open(scene, { frame: saved !== current });
    if (this.loadedModelKey) void this.keepCapture(bundle, ref.url, scene.id).finally(markStored);
    else markStored();
    if (this.loadedModelKey) {
      const { message, tone, ms } = captureSummary(scene.name, { ...bundle, warnings: [...bundle.warnings, ...this.modelWarnings] });
      // What open() did on its own (auto-orient, crop suggestion) rides along with the capture summary.
      this.toast(this.openNote ? `${message}. ${this.openNote}` : message, tone, this.openNote ? Math.max(ms, 6000) : ms);
    }
  }

  // ---------------------------------------------------------------- stored captures

  /** Saves a successfully opened bundle so a reload can reopen it without the zip. */
  private async keepCapture(bundle: CaptureBundle, url: string, sceneId: string): Promise<void> {
    const cache = await this.cache;
    if (!cache) return;
    requestPersistence();
    const ok = await cache.store({ url, sceneId, manifest: bundle.manifest, poses: bundle.poses, model: bundle.model, images: bundle.images });
    if (!ok) console.info(`Capture “${bundle.manifest.name}” was not kept for reloads (storage full or unavailable).`);
    await this.refreshStored();
  }

  /** Puts a cached bundle back in memory as if its zip had just been dropped. */
  private async loadFromCache(url: string, sceneId?: string): Promise<CaptureBundle | null> {
    const cache = await this.cache;
    const restored = await cache?.restore(url, sceneId);
    if (!restored) return null;
    const { entry, manifest, poses, model } = restored;
    const bundle: CaptureBundle = { manifest, poses, images: entry.images, root: '', warnings: [], model: { path: entry.modelPath, format: entry.format, data: model } };
    const previous = this.modelFiles.get(url);
    if (previous) URL.revokeObjectURL(previous);
    this.modelFiles.set(url, URL.createObjectURL(new Blob([model as BlobPart])));
    this.setCapture(bundle, url, null, Promise.resolve());
    return bundle;
  }

  private async openStored(entry: CachedCapture): Promise<void> {
    this.openMenu = false;
    const bundle = await this.loadFromCache(entry.url);
    if (!bundle) {
      this.toast(`“${entry.name}” is no longer stored. Drop “${entry.bundleName}” to open it.`, 'error', 6000);
      await this.refreshStored();
      return;
    }
    const saved = this.store.saved(entry.sceneId) ?? sceneFromCapture(bundle, entry.bundleName);
    this.loadedModelKey = '';
    await this.open({ ...saved, model: { ...saved.model, url: entry.url, format: entry.format } });
    if (this.loadedModelKey) this.toast(`Opened “${entry.name}” from this browser’s storage.`, 'info');
    await this.refreshStored();
  }

  private async forgetStored(entry: CachedCapture): Promise<void> {
    await (await this.cache)?.remove(entry.url);
    await this.refreshStored();
  }

  private async refreshStored(): Promise<void> {
    const cache = await this.cache;
    this.storedCaptures = cache ? await cache.list() : [];
    if (!this.storedCaptures.length) this.openMenu = false;
    // Only the Open menu depends on the list; a full render() would redraw the idle stage (it lands after the IndexedDB open, i.e. late).
    this.renderTopbar(this.store.scene);
  }

  private resolveModelUrl(ref: ModelRef): string | null {
    return resolveModelUrl(ref, this.modelFiles, this.baseUrl, location.href);
  }

  // ---------------------------------------------------------------- helpers

  private toastTimer = 0;
  private modelWarnings: string[] = [];
  toast(message: string, tone: 'info' | 'error' = 'info', ms = 3500): void {
    clearTimeout(this.toastTimer);
    this.toastEl.hidden = !message;
    this.toastEl.textContent = message;
    this.toastEl.dataset.tone = tone;
    if (message && ms) this.toastTimer = window.setTimeout(() => (this.toastEl.hidden = true), ms);
  }

  private positionDraftPin(): void {
    const p = this.draft && !this.draft.id ? this.viewer.project(this.draft.position) : null;
    this.draftPin.hidden = !p;
    if (p) this.draftPin.style.translate = `${p.x}px ${p.y}px`;
  }

  private panelCard(id: string): HTMLElement | null {
    return this.els.panel.querySelector(`[data-id="${CSS.escape(id)}"]`);
  }
}

/** Published close-ups are plain URLs: nothing to decode or cache. */
const URL_PHOTOS: PhotoSource = { errors: new Map(), get: (path) => Promise.resolve(path) };

