import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  computed,
  effect,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';

export const CROPPER_STAGE_SIZE = 280;
export const CROPPER_OUTPUT_SIZE = 512;

@Component({
  selector: 'app-avatar-cropper-modal',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './avatar-cropper-modal.component.html',
})
export class AvatarCropperModalComponent implements OnDestroy {
  private readonly imageEl = viewChild<ElementRef<HTMLImageElement>>('sourceImage');

  readonly file = input.required<File>();
  readonly confirm = output<File>();
  readonly cancel = output<void>();

  readonly stageSize = CROPPER_STAGE_SIZE;
  readonly objectUrl = signal<string | null>(null);
  readonly natWidth = signal(0);
  readonly natHeight = signal(0);
  readonly zoom = signal(1);
  readonly rotationDeg = signal<0 | 90 | 180 | 270>(0);
  readonly panX = signal(0);
  readonly panY = signal(0);
  readonly dragging = signal(false);
  readonly exporting = signal(false);

  private currentUrl: string | null = null;
  private dragStartX = 0;
  private dragStartY = 0;
  private dragBasePanX = 0;
  private dragBasePanY = 0;

  readonly ready = computed(() => this.natWidth() > 0 && this.natHeight() > 0);

  readonly baseScale = computed(() => {
    const nw = this.natWidth();
    const nh = this.natHeight();
    if (!nw || !nh) return 1;
    const rotated = this.rotationDeg() % 180 !== 0;
    const rotW = rotated ? nh : nw;
    const rotH = rotated ? nw : nh;
    return Math.max(this.stageSize / rotW, this.stageSize / rotH);
  });

  readonly effectiveScale = computed(() => this.baseScale() * this.zoom());

  readonly imgWidthPx = computed(() => this.natWidth() * this.effectiveScale());
  readonly imgHeightPx = computed(() => this.natHeight() * this.effectiveScale());

  readonly imageTransform = computed(() => {
    const x = this.panX().toFixed(2);
    const y = this.panY().toFixed(2);
    return `translate(calc(-50% + ${x}px), calc(-50% + ${y}px)) rotate(${this.rotationDeg()}deg)`;
  });

  readonly miniScale = 40 / this.stageSize;
  readonly miniImgWidthPx = computed(() => this.imgWidthPx() * this.miniScale);
  readonly miniImgHeightPx = computed(() => this.imgHeightPx() * this.miniScale);
  readonly miniImageTransform = computed(() => {
    const x = (this.panX() * this.miniScale).toFixed(2);
    const y = (this.panY() * this.miniScale).toFixed(2);
    return `translate(calc(-50% + ${x}px), calc(-50% + ${y}px)) rotate(${this.rotationDeg()}deg)`;
  });

  constructor() {
    effect(
      () => {
        const nextFile = this.file();
        this.revokeUrl();
        this.natWidth.set(0);
        this.natHeight.set(0);
        this.zoom.set(1);
        this.rotationDeg.set(0);
        this.panX.set(0);
        this.panY.set(0);
        const url = URL.createObjectURL(nextFile);
        this.currentUrl = url;
        this.objectUrl.set(url);
      },
      { allowSignalWrites: true },
    );
  }

  ngOnDestroy(): void {
    this.revokeUrl();
  }

  onImageLoad(event: Event): void {
    const img = event.target as HTMLImageElement;
    if (!img.naturalWidth || !img.naturalHeight) return;
    this.natWidth.set(img.naturalWidth);
    this.natHeight.set(img.naturalHeight);
    this.panX.set(0);
    this.panY.set(0);
  }

  onPointerDown(event: PointerEvent): void {
    if (!this.ready() || event.button !== 0) return;
    event.preventDefault();
    this.dragging.set(true);
    this.dragStartX = event.clientX;
    this.dragStartY = event.clientY;
    this.dragBasePanX = this.panX();
    this.dragBasePanY = this.panY();
    (event.currentTarget as HTMLElement)?.setPointerCapture?.(event.pointerId);
  }

  @HostListener('document:pointermove', ['$event'])
  onPointerMove(event: PointerEvent): void {
    if (!this.dragging()) return;
    const rawX = this.dragBasePanX + (event.clientX - this.dragStartX);
    const rawY = this.dragBasePanY + (event.clientY - this.dragStartY);
    this.setClampedPan(rawX, rawY);
  }

  @HostListener('document:pointerup')
  @HostListener('document:pointercancel')
  onPointerUp(): void {
    if (this.dragging()) {
      this.dragging.set(false);
    }
  }

  onStageWheel(event: WheelEvent): void {
    if (!this.ready()) return;
    event.preventDefault();
    const step = event.deltaY < 0 ? 0.14 : -0.14;
    this.setZoom(this.zoom() + step);
  }

  onZoomSlider(event: Event): void {
    const val = Number((event.target as HTMLInputElement).value);
    if (Number.isFinite(val)) {
      this.setZoom(val);
    }
  }

  stepZoom(delta: number): void {
    this.setZoom(this.zoom() + delta);
  }

  rotateRight(): void {
    if (!this.ready()) return;
    const next = (((this.rotationDeg() + 90) % 360) as 0 | 90 | 180 | 270);
    this.rotationDeg.set(next);
    this.setClampedPan(this.panX(), this.panY());
  }

  resetCrop(): void {
    this.zoom.set(1);
    this.rotationDeg.set(0);
    this.panX.set(0);
    this.panY.set(0);
  }

  async applyCrop(): Promise<void> {
    const img = this.imageEl()?.nativeElement;
    if (!img || !this.ready() || this.exporting()) return;

    this.exporting.set(true);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = CROPPER_OUTPUT_SIZE;
      canvas.height = CROPPER_OUTPUT_SIZE;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const ratio = CROPPER_OUTPUT_SIZE / this.stageSize;
      const scale = this.effectiveScale();
      const drawW = this.natWidth() * scale * ratio;
      const drawH = this.natHeight() * scale * ratio;

      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.translate(
        CROPPER_OUTPUT_SIZE / 2 + this.panX() * ratio,
        CROPPER_OUTPUT_SIZE / 2 + this.panY() * ratio,
      );
      ctx.rotate((this.rotationDeg() * Math.PI) / 180);
      ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
      ctx.restore();

      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob(
          (res) => {
            if (res) resolve(res);
            else canvas.toBlob(resolve, 'image/png');
          },
          'image/webp',
          0.92,
        );
      });
      if (!blob) return;

      const ext = blob.type === 'image/png' ? 'png' : 'webp';
      const outFile = new File([blob], `board-avatar-${Date.now()}.${ext}`, {
        type: blob.type || 'image/webp',
      });
      this.confirm.emit(outFile);
    } finally {
      this.exporting.set(false);
    }
  }

  private setZoom(rawZoom: number): void {
    const next = Math.round(Math.max(1, Math.min(4, rawZoom)) * 100) / 100;
    this.zoom.set(next);
    this.setClampedPan(this.panX(), this.panY());
  }

  private setClampedPan(rawX: number, rawY: number): void {
    const nw = this.natWidth();
    const nh = this.natHeight();
    if (!nw || !nh) return;
    const rotated = this.rotationDeg() % 180 !== 0;
    const dispW = (rotated ? nh : nw) * this.effectiveScale();
    const dispH = (rotated ? nw : nh) * this.effectiveScale();
    const maxPanX = Math.max(0, (dispW - this.stageSize) / 2);
    const maxPanY = Math.max(0, (dispH - this.stageSize) / 2);
    this.panX.set(Math.max(-maxPanX, Math.min(maxPanX, rawX)));
    this.panY.set(Math.max(-maxPanY, Math.min(maxPanY, rawY)));
  }

  private revokeUrl(): void {
    if (this.currentUrl) {
      URL.revokeObjectURL(this.currentUrl);
      this.currentUrl = null;
    }
    this.objectUrl.set(null);
  }
}
