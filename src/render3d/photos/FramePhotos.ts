/**
 * Puts the player's photos (store/photos.ts) into the frames of the houses that are furnished right now. Works
 * only when something changes – a frame comes or goes, a photo is hung – and then once: read the photo, draw it
 * onto its tile of the shared texture, give the frame's picture the shared material. Nothing runs per frame.
 */
import * as THREE from 'three';
import { applySoon } from '../../assets/loader';
import { getPhoto } from '../../io/photos';
import { isPhotoFrame } from '../../model/frames';
import type { FurnitureItem } from '../../model/types';
import { photoIn, usePhotos, type Hung } from '../../store/photos';
import { itemBatches } from '../StaticBatches';
import { cover, onTile, RIM, Tiles } from './tiles';

interface Frame {
  item: FurnitureItem;
  holder: THREE.Object3D;
  mesh: THREE.Mesh;
  /** the plain picture of an empty frame */
  plain: { geometry: THREE.BufferGeometry; material: THREE.Material };
  photo: string | null;
  /** what the frame shows now: the photo and its tile (null: the plain picture) */
  shows: string | null;
}

export class FramePhotos {
  private frames = new Map<string, Frame>();
  private tiles: Tiles;
  private atlas: THREE.DataTexture | null = null;
  private material: THREE.MeshStandardMaterial | null = null;
  /** width / height of the photos on the atlas */
  private shape = new Map<string, number>();
  /** photos that could not be read (deleted, another browser) */
  private missing = new Set<string>();
  private queue: string[] = [];
  private busy = false;
  /** the atlas before the last one, until its photos are on the new one */
  private old: THREE.Texture | null = null;
  private hung: Hung;
  private readonly off: () => void;

  constructor(
    private renderer: THREE.WebGLRenderer,
    /** pixels of a tile */
    private px: number,
    /** something else is to be seen: draw */
    private changed: () => void,
  ) {
    this.tiles = new Tiles(2, 4);
    this.hung = usePhotos.getState().hung;
    this.off = usePhotos.subscribe((s) => {
      if (s.hung === this.hung) return;
      this.hung = s.hung;
      this.missing.clear();
      for (const f of this.frames.values()) this.assign(f);
    });
    renderer.domElement.addEventListener('webglcontextrestored', this.redo);
  }

  /** A placed item appeared (before it is batched). */
  add(item: FurnitureItem, holder: THREE.Object3D): void {
    if (!isPhotoFrame(item.catalogId)) return;
    let mesh: THREE.Mesh | null = null;
    holder.traverse((o) => {
      if (o.userData.part === 'photo') mesh = (o.children.find((c) => (c as THREE.Mesh).isMesh) as THREE.Mesh | undefined) ?? null;
    });
    if (!mesh) return;
    const m = mesh as THREE.Mesh;
    const f: Frame = { item, holder, mesh: m, plain: { geometry: m.geometry, material: m.material as THREE.Material }, photo: null, shows: null };
    this.frames.set(item.id, f);
    this.assign(f);
  }

  remove(id: string): void {
    const f = this.frames.get(id);
    if (!f) return;
    this.frames.delete(id);
    if (f.photo) this.tiles.free(f.photo);
    if (f.shows) f.mesh.geometry.dispose();
    // (a tile may be free now for a photo that found none)
    for (const g of this.frames.values()) if (g.photo && !g.shows) this.want(g.photo);
  }

  dispose(): void {
    this.off();
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.redo);
    this.atlas?.dispose();
    this.old?.dispose();
    this.material?.dispose();
    this.frames.clear();
    this.queue = [];
  }

  private assign(f: Frame): void {
    const photo = photoIn(this.hung, f.item.id);
    if (photo === f.photo) return;
    if (f.photo) this.tiles.free(f.photo);
    f.photo = photo;
    if (photo) {
      this.tiles.use(photo);
      // (on the atlas already: at once)
      if (this.tiles.find(photo) >= 0 && this.shape.has(photo)) return this.show(f);
      this.want(photo);
    } else this.swap(f, false);
  }

  private want(photo: string): void {
    if (this.missing.has(photo) || this.queue.includes(photo)) return;
    this.queue.push(photo);
    void this.work();
  }

  /** One photo after the other: read, make it small, draw it onto its tile. */
  private async work(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    for (let photo = this.queue[0]; photo; photo = this.queue[0]) {
      try {
        await this.fetch(photo);
      } catch (err) {
        this.missing.add(photo);
        console.warn('photo not shown', err);
      }
      this.queue.shift();
    }
    this.busy = false;
    this.old?.dispose();
    this.old = null;
  }

  private async fetch(photo: string): Promise<void> {
    if (!this.tiles.used(photo)) return;
    const blob = await getPhoto(photo);
    if (!blob) {
      this.missing.add(photo);
      for (const f of this.frames.values()) if (f.photo === photo) this.swap(f, false);
      return;
    }
    const inner = this.px - 2 * RIM;
    const image = await createImageBitmap(blob);
    const shape = image.width / image.height;
    // squeezed into the square, over a copy that fills the rim
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = this.px;
    const g = canvas.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(image, 0, 0, this.px, this.px);
    g.drawImage(image, RIM, RIM, inner, inner);
    image.close();
    await new Promise<void>((done) => applySoon(() => {
      this.shape.set(photo, shape);
      if (this.tiles.used(photo)) this.put(photo, canvas);
      done();
    }));
  }

  /** Onto the atlas, then into every frame that waits for it. */
  private put(photo: string, canvas: HTMLCanvasElement): void {
    let tile = this.tiles.take(photo);
    if (tile === 'grow') {
      this.grow();
      tile = this.tiles.take(photo);
    }
    if (typeof tile !== 'number' || tile < 0) return;
    const src = new THREE.CanvasTexture(canvas);
    const { side } = this.tiles;
    this.renderer.copyTextureToTexture(src, this.sheet(), null, new THREE.Vector2((tile % side) * this.px, Math.floor(tile / side) * this.px));
    src.dispose();
    for (const f of this.frames.values()) if (f.photo === photo) this.show(f);
  }

  private sheet(): THREE.DataTexture {
    if (this.atlas) return this.atlas;
    const size = this.tiles.side * this.px;
    const t = new THREE.DataTexture(null, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.colorSpace = THREE.SRGBColorSpace;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.anisotropy = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());
    // (memory on the graphics card only: there is nothing to send yet)
    t.source.dataReady = false;
    t.needsUpdate = true;
    this.renderer.initTexture(t);
    this.atlas = t;
    this.material ??= new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.62, metalness: 0 });
    this.material.map = t;
    return t;
  }

  /** More photos than tiles: a larger atlas, drawn anew. */
  private grow(): void {
    this.reset(this.tiles.side * 2);
  }

  /** The graphics card lost its memory. */
  private readonly redo = (): void => {
    if (this.atlas) this.reset(this.tiles.side);
  };

  private reset(side: number): void {
    this.old?.dispose();
    this.old = this.atlas;
    this.atlas = null;
    this.material = null;
    this.tiles.clear(side);
    this.shape.clear();
    // (the frames keep showing the old atlas until their photo is on the new one)
    for (const f of this.frames.values()) if (f.photo) this.want(f.photo);
  }

  private show(f: Frame): void {
    if (!f.photo || this.frames.get(f.item.id) !== f || !this.material) return;
    if (this.tiles.find(f.photo) < 0) return;
    this.swap(f, true);
  }

  private swap(f: Frame, photo: boolean): void {
    if (!photo && !f.shows) return;
    if (f.shows) f.mesh.geometry.dispose();
    f.shows = photo ? f.photo : null;
    f.mesh.geometry = photo ? this.picture(f) : f.plain.geometry;
    f.mesh.material = photo ? this.material! : f.plain.material;
    // (drawn through the shared batches: put it into the right one)
    itemBatches.current?.refresh(f.holder);
    this.changed();
  }

  /** The frame's picture with the photo's place on the atlas as texture coordinates. */
  private picture(f: Frame): THREE.BufferGeometry {
    const g = f.plain.geometry.clone();
    g.computeBoundingBox();
    const { min, max } = g.boundingBox!;
    const w = max.x - min.x || 1;
    const h = max.y - min.y || 1;
    const part = cover(this.shape.get(f.photo!) ?? w / h, w / h);
    const tile = this.tiles.find(f.photo!);
    const p = g.getAttribute('position');
    const uv = g.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) {
      const x = (p.getX(i) - min.x) / w;
      // (a mirrored frame does not mirror the photo)
      uv.setXY(i, ...onTile(tile, this.tiles.side, this.px, part, f.item.mirror ? 1 - x : x, (p.getY(i) - min.y) / h));
    }
    return g;
  }
}
